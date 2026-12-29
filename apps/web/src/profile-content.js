import { contentPolicy } from './user-content.js';
import { createRequire } from 'node:module';
import { domainToASCII } from 'node:url';
import { isIP } from 'node:net';
const require = createRequire(import.meta.url);
export const MARKDOWN_MARKER = '<!-- walltaker:markdown -->\n';
export const markdownSource = (value) =>
  String(value ?? '').startsWith(MARKDOWN_MARKER) ? String(value).slice(MARKDOWN_MARKER.length) : String(value ?? '');
export const dumpMarkdown = (value) => MARKDOWN_MARKER + markdownSource(value);
export const isMarkdown = (value) => String(value ?? '').startsWith(MARKDOWN_MARKER);
export function markdown(value) {
  return require('marked').marked.parse(markdownSource(value), { gfm: true, breaks: true });
}
// The default policy is for trusted application documents. Rich profile markup
// is permitted only inside a separate, script-disabled sandbox document.
const tags =
  'p br strong b em i u s del blockquote ul ol li dl dt dd h1 h2 h3 h4 h5 h6 hr pre code small span div table thead tbody tfoot tr th td caption a img'.split(
    ' ',
  );
export function sanitizeProfileHTML(value, { isolated = false } = {}) {
  const sanitize = require('sanitize-html');
  const source = contentPolicy.inspect(String(value ?? ''), 'profile', {
    maxCharacters: 100000,
    maxBytes: 400000,
  }).valid
    ? String(value ?? '')
    : '[Content withheld for safety; contact a moderator.]';
  return sanitize(source, {
    allowedTags: isolated
      ? [
          ...tags,
          'style',
          'link',
          'section',
          'article',
          'header',
          'footer',
          'aside',
          'nav',
          'figure',
          'figcaption',
          'details',
          'summary',
          'video',
          'source',
        ]
      : tags,
    ...(isolated ? { allowVulnerableTags: true } : {}),
    allowedAttributes: {
      ...(isolated
        ? {
            '*': ['class', 'id', 'style', 'title', 'lang', 'dir'],
            link: ['href', 'rel', 'media'],
            video: [
              'src',
              'poster',
              'autoplay',
              'muted',
              'loop',
              'playsinline',
              'controls',
              'width',
              'height',
              'preload',
              'crossorigin',
            ],
            source: ['src', 'type', 'media'],
          }
        : {}),
      a: ['href', 'title', 'rel', 'target'],
      img: ['src', 'alt', 'title', 'width', 'height'],
      th: ['colspan', 'rowspan'],
      td: ['colspan', 'rowspan'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: {
      img: ['http', 'https'],
      video: ['http', 'https'],
      source: ['http', 'https'],
      link: ['http', 'https'],
    },
    allowProtocolRelative: false,
    nonTextTags: ['style', 'script', 'textarea', 'option', 'iframe', 'svg', 'math', 'object', 'template', 'noscript'],
    transformTags: {
      a: sanitize.simpleTransform('a', { rel: 'noopener noreferrer', target: '_blank' }),
      link: (tagName, attributes) => ({
        tagName,
        attribs: {
          href: attributes.href || '',
          rel: 'stylesheet',
          ...(attributes.media ? { media: attributes.media } : {}),
        },
      }),
      // Anonymous CORS avoids credentialed/no-CORS media requests rejected by
      // hosts such as e621. Profile markup cannot opt into remote credentials.
      video: sanitize.simpleTransform('video', { muted: '', crossorigin: 'anonymous' }),
    },
  });
}
export function renderedProfile(content, advanced, options = {}) {
  if (!String(content || '').trim()) return '<blockquote><small>No profile description... yet!</small></blockquote>';
  if (!contentPolicy.inspect(String(content || ''), 'profile', { maxCharacters: 100000, maxBytes: 400000 }).valid)
    return '<p>Content withheld for safety; contact a moderator.</p>';
  if (isMarkdown(content)) return '<blockquote>' + sanitizeProfileHTML(markdown(content), options) + '</blockquote>';
  if (advanced) return sanitizeProfileHTML(content, options);
  const sanitized = sanitizeProfileHTML(content, options);
  return (
    '<blockquote>' +
    sanitized
      .replace(/\r\n?/g, '\n')
      .split(/\n\n+/)
      .map((p) => '<p>' + p.replaceAll('\n', '<br>') + '</p>')
      .join('\n\n') +
    '</blockquote>'
  );
}
export function normalizeHostname(value) {
  try {
    const host = String(value || '')
      .trim()
      .toLowerCase()
      .replace(/^\[|\]$/g, '')
      .replace(/\.$/, '');
    if (isIP(host)) return host;
    const ascii = domainToASCII(host);
    return ascii &&
      ascii.length <= 253 &&
      ascii.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
      ? ascii
      : null;
  } catch {
    return null;
  }
}
function hostname(value) {
  try {
    const raw = String(value || '').trim();
    if (!raw || /^(?:#|mailto:|tel:)/i.test(raw) || (raw.startsWith('/') && !raw.startsWith('//'))) return null;
    const url = new URL(raw.startsWith('//') ? 'https:' + raw : raw);
    return ['http:', 'https:'].includes(url.protocol) ? normalizeHostname(url.hostname) : null;
  } catch {
    return null;
  }
}
export function filterProfileDomains(content, rules = [], { stylesheet = false } = {}) {
  const domains = new Set(),
    blockedDomains = new Set();
  function blocked(value) {
    const host = hostname(value);
    if (!host) return false;
    domains.add(host);
    const candidates = host.includes(':') ? [host] : host.split('.').map((_, i) => host.split('.').slice(i).join('.'));
    const rule = candidates
      .map((domain) => rules.find((r) => r.domain === domain && !['pending', 0, '0'].includes(r.status)))
      .find(Boolean);
    if (rule && [2, '2', 'blocked'].includes(rule.status)) {
      blockedDomains.add(rule.domain);
      return true;
    }
    return false;
  }
  function css(value) {
    return String(value)
      .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi, (raw, a, b, c) =>
        blocked((a ?? b ?? c ?? '').trim()) ? 'url("")' : raw,
      )
      .replace(/(@import\s+)(["'])(.*?)\2/gi, (raw, prefix, quote, url) =>
        blocked(url) ? prefix + quote + quote : raw,
      );
  }
  function html(value) {
    const { parseDocument } = require('htmlparser2'),
      serialize = require('dom-serializer').default;
    const document = parseDocument(String(value));
    function walk(node) {
      if (node.attribs) {
        for (const key of ['action', 'cite', 'formaction', 'href', 'poster', 'src'])
          if (key in node.attribs && blocked(node.attribs[key])) delete node.attribs[key];
        if (node.attribs.style) node.attribs.style = css(node.attribs.style);
      }
      if (node.name === 'style')
        for (const child of node.children || []) if (child.type === 'text') child.data = css(child.data);
      for (const child of node.children || []) walk(child);
    }
    walk(document);
    return serialize(document);
  }
  let filtered = String(content ?? '');
  if (stylesheet) filtered = css(filtered);
  else if (isMarkdown(filtered)) {
    let source = markdownSource(filtered);
    const marked = require('marked').marked,
      tokens = marked.lexer(source, { gfm: true, breaks: true }),
      replacements = [];
    marked.walkTokens(tokens, (token) => {
      if (['link', 'image'].includes(token.type) && blocked(token.href))
        replacements.push([token.raw, `${token.type === 'image' ? '!' : ''}[${token.text}]()`]);
      else if (token.type === 'html') {
        const clean = html(token.raw);
        if (clean !== token.raw) replacements.push([token.raw, clean]);
      } else if (token.type === 'def' && blocked(token.href)) replacements.push([token.raw, '']);
    });
    for (const [raw, clean] of replacements) source = source.replaceAll(raw, clean);
    filtered = MARKDOWN_MARKER + source;
  } else filtered = html(filtered);
  return {
    content: blockedDomains.size ? filtered : String(content ?? ''),
    domains: [...domains].sort(),
    blocked_domains: [...blockedDomains].sort(),
  };
}
