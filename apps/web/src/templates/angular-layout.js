import { createRequire } from 'node:module';
import { layout } from './layout.js';
import { shellModel } from '../shell-view.js';
const require = createRequire(import.meta.url);
const { parseDocument } = require('htmlparser2');
const { Element } = require('domhandler');
const serialize = require('dom-serializer').default;

// Keep the existing head, assets and usable initial HTML. The pilot pages do
// not load the legacy application bundle or include active Hotwire elements.
export function angularLayout(view, content, title, page, secret, feature) {
  const doc = parseDocument(String(layout({ ...view, angularStandalone: true }, content, title)));
  let body;
  function walk(node) {
    if (node.name === 'body') body = node;
    if (node.name === 'turbo-frame') node.name = 'div';
    if (node.attribs)
      for (const key of Object.keys(node.attribs)) {
        if (
          key === 'data-controller' ||
          key === 'data-action' ||
          key.startsWith('data-turbo') ||
          /^data-.*-(?:target|value)$/.test(key)
        )
          delete node.attribs[key];
      }
    if (node.children) {
      node.children = node.children.filter((child) => child.name !== 'turbo-cable-stream-source');
      node.children.forEach(walk);
    }
  }
  walk(doc);
  const scripts = body.children.filter((n) => n.name === 'script');
  const children = body.children.filter((n) => n.name !== 'script');
  const root = new Element(
    'walltaker-app',
    { 'data-state': JSON.stringify({ shell: shellModel(view, secret), page, feature }) },
    children,
  );
  children.forEach((child) => (child.parent = root));
  body.children = [root, ...scripts];
  root.parent = body;
  return serialize(doc);
}
