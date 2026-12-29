// Only trusted route code selects framing exceptions. Never accept policy or
// nonce values from request headers, query parameters, stored HTML or backend data.
export function contentSecurityPolicy(
  nonce,
  baseUrl,
  { ancestors = 'none', codeEditor = false, surface = false } = {},
) {
  if (surface)
    return "sandbox allow-same-origin; default-src 'none'; script-src 'none'; script-src-attr 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; connect-src 'none'; worker-src 'none'; style-src 'self' 'unsafe-inline' https:; img-src 'self' https: http: data:; media-src 'self' https: http:; font-src 'self' https: data:";
  const socket = new URL('/cable', baseUrl);
  socket.protocol = socket.protocol === 'https:' ? 'wss:' : 'ws:';
  const framing = { none: "'none'", self: "'self'", public: '*' }[ancestors];
  if (!framing) throw new Error('Invalid CSP framing mode');
  return [
    "default-src 'self'",
    `script-src 'nonce-${nonce}' 'strict-dynamic'`,
    "script-src-attr 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    `frame-ancestors ${framing}`,
    "frame-src 'self'",
    // User CSS is confined to a separate script-disabled profile document.
    "style-src 'self' 'unsafe-inline' https:",
    "img-src 'self' https: http: data: blob:",
    "media-src 'self' https: http: blob:",
    "font-src 'self' https: data:",
    `connect-src 'self' ${socket.origin} https://unpkg.com https://api.iconify.design https://api.simplesvg.com https://api.unisvg.com`,
    `worker-src ${codeEditor ? "'self'" : "'none'"}`,
    "manifest-src 'self'",
  ].join('; ');
}
