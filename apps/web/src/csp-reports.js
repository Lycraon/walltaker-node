import { createHmac } from 'node:crypto';
import { normalizeCspReports } from '../../shared/csp-report.mjs';
import { HttpError } from './errors.js';

export function createCspCollector({ secretKeyBase, collect, logger, now = Date.now }) {
  const clients = new Map();
  let minute = -1,
    total = 0,
    lastFailure = -Infinity;
  return async (req, { baseUrl, ip, release }) => {
    if (req.method !== 'POST') throw new HttpError(405, 'POST required.', { allow: 'POST' });
    const type = String(req.headers['content-type'] || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (!['application/csp-report', 'application/reports+json'].includes(type))
      throw new HttpError(415, 'CSP reports required.');
    if (req.headers.origin && req.headers.origin !== 'null' && req.headers.origin !== new URL(baseUrl).origin)
      throw new HttpError(403, 'Same-origin reports required.');
    const current = Math.floor(now() / 60000);
    if (current !== minute) {
      minute = current;
      total = 0;
      clients.clear();
    }
    const clientKey = createHmac('sha256', secretKeyBase)
      .update('csp-rate:' + current + ':' + ip)
      .digest('hex');
    const count = clients.get(clientKey) || 0;
    if (total >= 600 || count >= 60)
      throw new HttpError(429, 'Report rate limit reached.', { 'retry-after': '60' });
    total++;
    clients.set(clientKey, count + 1);
    if (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity')
      throw new HttpError(415, 'Uncompressed reports required.');
    if (Number(req.headers['content-length']) > 32768) throw new HttpError(413, 'Report too large.');
    const chunks = [];
    let size = 0;
    const timeout = setTimeout(() => req.destroy(), 3000);
    timeout.unref();
    try {
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > 32768) throw new HttpError(413, 'Report too large.');
        chunks.push(chunk);
      }
    } finally {
      clearTimeout(timeout);
    }
    let payload;
    try {
      payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new HttpError(400, 'Invalid report JSON.');
    }
    if (Array.isArray(payload) && payload.length > 10) throw new HttpError(413, 'Too many reports.');
    const reports = normalizeCspReports(payload, baseUrl, release);
    if (!reports.length) return;
    try {
      await collect({ reports, client_key: clientKey, base_url: baseUrl });
    } catch {
      if (now() - lastFailure > 60000) {
        lastFailure = now();
        logger?.error(JSON.stringify({ event: 'csp-report-storage-unavailable' }));
      }
    }
  };
}
