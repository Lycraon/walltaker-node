import { parseDocument, DomUtils } from 'htmlparser2';
import valueParser from 'postcss-value-parser';

// Operate on already sanitized markup, after blocked domains are removed.
// Rewriting is render-only: the editor and database keep the original URLs.
export function profileMedia(source, css, media) {
  if (typeof media !== 'function') return { source, css };
  const urls = new Map();
  const rewrite = url => {
    if (!urls.has(url)) urls.set(url, media(url));
    return urls.get(url);
  };
  const stylesheet = value => {
    const parsed = valueParser(value);
    parsed.walk(node => {
      if (node.type !== 'function' || node.value.toLowerCase() !== 'url') return;
      const parts = node.nodes.filter(part => !['space', 'comment'].includes(part.type));
      if (parts.length !== 1 || !['string', 'word'].includes(parts[0].type)) return false;
      const original = parts[0].value;
      const replacement = rewrite(original);
      if (replacement !== original) {
        node.nodes = [{ type: 'string', quote: '"', value: replacement }];
      }
      return false;
    });
    return parsed.toString();
  };
  const document = parseDocument(source);
  for (const node of DomUtils.findAll(node => !!node.attribs, document.children)) {
    const attributes = { img: ['src'], video: ['src', 'poster'], source: ['src'] }[node.name] || [];
    for (const attribute of attributes) {
      if (node.attribs[attribute]) node.attribs[attribute] = rewrite(node.attribs[attribute]);
    }
    if (node.attribs.style) node.attribs.style = stylesheet(node.attribs.style);
    if (node.name === 'style') {
      for (const child of node.children) if (child.type === 'text') child.data = stylesheet(child.data);
    }
  }
  return { source: DomUtils.getInnerHTML(document), css: stylesheet(css) };
}
