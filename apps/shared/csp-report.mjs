// Reports are untrusted telemetry. Never retain policies/nonces, code samples,
// referrers, URL credentials/query strings, user agents, or raw request bodies.
export const CSP_REPORT_PATH = '/csp-reports';
export const CSP_GROUP_LIMIT = 20000;
export function reportResource(value, baseUrl) {
  if (typeof value !== 'string' || !value || value.length > 8192) return '';
  if (
    ['inline', 'eval', 'wasm-eval', 'self', 'none', '[browser extension]', '[other resource]'].includes(value)
  )
    return value;
  if (/^(?:chrome|moz|safari)-extension:/.test(value)) return '[browser extension]';
  if (/^(?:data|blob|about):/.test(value)) return value.split(':')[0] + ':';
  try {
    const url = new URL(value, baseUrl);
    if (!['https:', 'http:'].includes(url.protocol)) return '[other resource]';
    const origin = new URL(baseUrl).origin;
    if (url.origin !== origin) return url.origin.slice(0, 256);
    if (url.pathname.startsWith('/node-assets/') && /^[-a-zA-Z0-9_./]+$/.test(url.pathname))
      return (url.origin + url.pathname).slice(0, 512);
    if (url.pathname === '/e621-media') return url.origin + '/e621-media';
    return url.origin + '/[application resource]';
  } catch {
    return '';
  }
}
export function reportPage(value, baseUrl) {
  if (typeof value !== 'string' || value.length > 8192) return null;
  try {
    const url = new URL(value);
    if (url.origin !== new URL(baseUrl).origin || url.username || url.password) return null;
    const path = url.pathname;
    // Only known, non-secret route shapes are retained. In particular, password
    // reset, invitation and delegated-session tokens cannot enter these logs.
    if (
      /^\/(?:users\/[^/]{1,300}(?:\/(?:profile-document|profile-surface|edit|history|sets|kinks|leashes|profiles))?|links(?:\/(?:new|\d{1,19})(?:\/(?:edit|embed|wizard\/[a-z_]+))?)?|profiles(?:\/\d{1,19}(?:\/preview)?)?|mod_tools(?:\/[a-z_]+|\/\d{1,19}){0,4}|help(?:\/[a-z_]+){0,3}|browse|search|settings|login|signup|history|leaderboard|friendships(?:\/[a-z_]+|\/\d{1,19}){0,2}|messages(?:\/[a-z_]+|\/\d{1,19}){0,3}|notifications(?:\/\d{1,19})?|leashes\/\d{1,19}(?:\/edit)?|kinks(?:\/\d{1,19})?|link_lists(?:\/\d{1,19})?|news_room\/index)?$/.test(
        path,
      )
    )
      return path.slice(0, 512);
    return '/[redacted path]';
  } catch {
    return null;
  }
}
export function normalizeCspReports(payload, baseUrl, release = '') {
  const entries = Array.isArray(payload) ? payload : [payload];
  if (entries.length > 10) throw new Error('Too many reports');
  const output = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const modern = entry.type === 'csp-violation';
    const body = modern ? entry.body : entry['csp-report'];
    if (!body || typeof body !== 'object' || Array.isArray(body)) continue;
    const page = reportPage(body.documentURL ?? body['document-uri'] ?? entry.url, baseUrl);
    const directive = body.effectiveDirective ?? body['effective-directive'] ?? body['violated-directive'];
    if (!page || typeof directive !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(directive)) continue;
    const blocked = reportResource(body.blockedURL ?? body['blocked-uri'], baseUrl);
    const source = reportResource(body.sourceFile ?? body['source-file'], baseUrl);
    const position = (value) => (Number.isInteger(value) && value >= 0 && value <= 10000000 ? value : 0);
    const noise = blocked === '[browser extension]' || source === '[browser extension]';
    const security =
      /^(?:script-src|object-src|base-uri|form-action|frame-src|frame-ancestors|worker-src|connect-src|trusted-types|require-trusted-types-for)/.test(
        directive,
      );
    output.push({
      page_path: page,
      directive,
      blocked_resource: blocked,
      source_file: source,
      line_number: position(body.lineNumber ?? body['line-number']),
      column_number: position(body.columnNumber ?? body['column-number']),
      disposition: body.disposition === 'report' ? 'report' : 'enforce',
      severity: noise ? 'extension' : security ? 'security' : 'resource',
      context: entry.profileSandbox === true ? 'profile' : 'document',
      release: /^[a-f0-9]{7,40}$/.test(release) ? release : '',
    });
  }
  return output;
}
