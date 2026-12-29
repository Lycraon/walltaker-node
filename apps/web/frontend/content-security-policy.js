// Turbo is a trusted script loader under strict-dynamic. Pages and fragments
// must not turn stored markup into executable scripts during navigation.
function visitScripts(root, callback) {
  root.querySelectorAll('script').forEach(callback);
  root.querySelectorAll('template').forEach((template) => visitScripts(template.content, callback));
}
function inertHTML(source) {
  const fullDocument = /^\s*(?:<!doctype\b|<html\b)/i.test(source);
  const root = fullDocument
    ? new DOMParser().parseFromString(source, 'text/html')
    : document.createElement('template');
  if (!fullDocument) root.innerHTML = source;
  visitScripts(fullDocument ? root : root.content, (script) =>
    script.setAttribute('data-turbo-eval', 'false'),
  );
  return fullDocument ? '<!doctype html>' + root.documentElement.outerHTML : root.innerHTML;
}
// Capture runs before Turbo's response/stream observers. Replacing this getter
// keeps Response URL, redirect, status and headers intact (including fresh CSP).
addEventListener(
  'turbo:before-fetch-response',
  (event) => {
    const response = event.detail.fetchResponse;
    if (!response.isHTML) return;
    const html = response.responseHTML.then((source) => (source == null ? source : inertHTML(source)));
    Object.defineProperty(response, 'responseHTML', { value: html });
  },
  true,
);
const removeScripts = (root) => root && visitScripts(root, (script) => script.remove());
addEventListener('turbo:before-render', (event) => removeScripts(event.detail.newBody), true);
addEventListener('turbo:before-frame-render', (event) => removeScripts(event.detail.newFrame), true);
// WebSocket and programmatic streams do not pass through a fetch response.
addEventListener('turbo:before-stream-render', (event) => removeScripts(event.detail.newStream), true);
