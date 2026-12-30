import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { Router } from '../src/router.js';
import { nativeAssets, assetUrl } from '../src/native-assets.js';
import { normalizeCspReports } from '../../shared/csp-report.mjs';
import { moderationPages } from '../src/templates/moderation.js';
import { contentSecurityPolicy, reportingHeaders } from '../src/content-security-policy.js';

const base = 'https://walltaker.test';
test('HTTPS policies advertise modern delivery and legacy fallback without weakening script protection', () => {
  const policy = contentSecurityPolicy('test-nonce', base);
  assert.match(policy, /report-uri https:\/\/walltaker.test\/csp-reports; report-to csp$/);
  assert.equal(reportingHeaders(base)['reporting-endpoints'], 'csp="https://walltaker.test/csp-reports"');
  assert.match(policy, /script-src 'nonce-test-nonce' 'strict-dynamic'; script-src-attr 'none'/);
  assert.doesNotMatch(policy, /script-src[^;]*(?:unsafe-eval|unsafe-inline)/);
  assert.doesNotMatch(contentSecurityPolicy('test-nonce', 'http://localhost'), /report-to/);
  assert.deepEqual(reportingHeaders('http://localhost'), {});
});
const legacy = (url = base + '/users/Alice?token=SECRET#PRIVATE') => ({
  'csp-report': {
    'document-uri': url,
    'effective-directive': 'script-src-attr',
    'blocked-uri': 'inline',
    'source-file': base + '/node-assets/app.js?token=SECRET',
    'line-number': 17,
    'column-number': 2,
    'original-policy': "script-src 'nonce-SECRET'",
    'script-sample': 'SECRET',
    referrer: base + '/password/SECRET',
  },
});
async function fixture(t, { fail = false } = {}) {
  const records = [],
    calls = [],
    errors = [];
  const router = new Router(),
    { assets } = await nativeAssets();
  const script = assetUrl(assets, 'application.js');
  router.add(
    'GET',
    '/probe',
    (ctx) =>
      ctx.send(
        200,
        `<!doctype html><script nonce="${ctx.cspNonce}" type="module" src="${script}"></script><button id="bad" onclick="window.executed=true">Probe</button><iframe id="profile" data-controller="profile-content" data-action="load->profile-content#loaded" sandbox="allow-same-origin" srcdoc="&lt;meta http-equiv='Content-Security-Policy' content=&quot;default-src 'none'; img-src 'none'; script-src 'none'&quot;&gt;&lt;body&gt;Profile&lt;/body&gt;"></iframe>`,
        { 'content-type': 'text/html' },
      ),
    { public: true },
  );
  const server = http.createServer(
    createApp(
      {
        baseUrl: 'http://localhost',
        allowedHosts: ['localhost', '127.0.0.1'],
        secretKeyBase: 'csp-collection-test',
        publicEnv: { COMMIT_HASH: 'abcdef1234567' },
      },
      {
        router,
        logger: { error: (line) => errors.push(line) },
        backend: async (group, op, input, options) => {
          calls.push({ group, op, options });
          assert.equal(group, 'moderation');
          assert.equal(op, 'csp-report');
          if (fail) throw Error('unavailable');
          records.push(...input.reports);
          return { accepted: input.reports.length };
        },
      },
    ),
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  const origin = 'http://localhost:' + server.address().port;
  return {
    origin,
    records,
    calls,
    errors,
    post: (payload, type = 'application/csp-report', headers = {}) =>
      fetch(origin + '/csp-reports', {
        method: 'POST',
        headers: { 'content-type': type, ...headers },
        body: typeof payload === 'string' ? payload : JSON.stringify(payload),
      }),
  };
}

test('both browser formats normalize to bounded metadata without credentials or executable content', () => {
  const a = normalizeCspReports(legacy(), base, 'abcdef1234567')[0];
  assert.equal(a.page_path, '/users/Alice');
  assert.equal(a.blocked_resource, 'inline');
  assert.equal(a.source_file, base + '/node-assets/app.js');
  assert.equal(a.severity, 'security');
  assert.ok(!JSON.stringify(a).includes('SECRET'));
  assert.ok(!JSON.stringify(a).includes('PRIVATE'));
  const b = normalizeCspReports(
    [
      {
        type: 'csp-violation',
        body: {
          documentURL: base + '/links/12/edit?key=SECRET',
          effectiveDirective: 'script-src-elem',
          blockedURL: 'https://name:password@evil.test/exfil?secret=SECRET',
          sourceFile: 'chrome-extension://extension/private.js',
          lineNumber: -1,
        },
      },
    ],
    base,
  )[0];
  assert.equal(b.page_path, '/links/12/edit');
  assert.equal(b.blocked_resource, 'https://evil.test');
  assert.equal(b.source_file, '[browser extension]');
  assert.equal(b.severity, 'extension');
  assert.equal(b.line_number, 0);
  assert.equal(
    normalizeCspReports(legacy(base + '/password_resets/SECRETTOKEN'), base)[0].page_path,
    '/[redacted path]',
  );
  assert.equal(normalizeCspReports(legacy('https://other.test/'), base).length, 0);
  assert.equal(
    normalizeCspReports({ 'csp-report': { 'document-uri': base, 'effective-directive': '<script>' } }, base)
      .length,
    0,
  );
});

test('collector accepts legacy and batched reports without sessions or CSRF, while rejecting abuse', async (t) => {
  const f = await fixture(t);
  assert.equal(
    (
      await f.post(legacy(f.origin + '/browse?key=SECRET'), 'application/csp-report', {
        cookie: 'secret-cookie',
      })
    ).status,
    204,
  );
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].options.cookie, undefined);
  assert.equal(f.records[0].release, 'abcdef1234567');
  assert.ok(!JSON.stringify(f.records).includes('SECRET'));
  assert.equal(
    (
      await f.post(
        [
          {
            type: 'csp-violation',
            body: {
              documentURL: f.origin + '/links/12',
              effectiveDirective: 'script-src-elem',
              blockedURL: 'eval',
            },
          },
        ],
        'application/reports+json',
      )
    ).status,
    204,
  );
  assert.equal((await f.post('{}', 'text/plain')).status, 415);
  assert.equal((await f.post('{bad')).status, 400);
  assert.equal((await f.post('x'.repeat(32769))).status, 413);
  assert.equal((await f.post(Array(11).fill({}), 'application/reports+json')).status, 413);
  assert.equal(
    (await f.post(legacy(f.origin + '/'), undefined, { origin: 'https://other.test' })).status,
    403,
  );
  assert.equal((await fetch(f.origin + '/csp-reports')).status, 405);
  assert.equal(f.records.length, 2);
});

test('collector throttles a reporter and fails closed when storage is unavailable', async (t) => {
  const f = await fixture(t, { fail: true });
  for (let i = 0; i < 60; i++) assert.equal((await f.post(legacy(f.origin + '/browse'))).status, 204);
  const denied = await f.post(legacy(f.origin + '/browse'));
  assert.equal(denied.status, 429);
  assert.equal(denied.headers.get('retry-after'), '60');
  assert.equal(f.errors.length, 1);
  assert.ok(!f.errors[0].includes('SECRET'));
});

test('admin report rows render all hostile values as inert text and never link to attacker resources', () => {
  const attack = '<img src=x onerror=alert(1)><script>attack()</script>';
  const output = String(
    moderationPages['mod-csp-reports']({
      cspReports: {
        filter: 'all',
        page: 1,
        count: 1,
        groups: 1,
        capacity: 20000,
        capacity_dropped: 0,
        rate_dropped_today: 0,
        records: [
          {
            page_path: attack,
            directive: attack,
            blocked_resource: attack,
            source_file: attack,
            last_seen: attack,
            first_seen: attack,
            release: attack,
            occurrences: attack,
          },
        ],
      },
    }),
  );
  assert.ok(!output.includes('<img'));
  assert.ok(!output.includes('<script'));
  assert.ok(output.includes('&lt;img'));
  assert.ok(!output.includes('href="https://'));
});

test(
  'browsers deliver actual CSP blocks and parent code reports sandbox violations without enabling scripts',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const { chromium } = await import('playwright-core');
    const f = await fixture(t);
    const browser = await chromium.launch({
      executablePath: process.env.WALLTAKER_TEST_BROWSER,
      headless: true,
      args: ['--no-sandbox'],
    });
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.route('**/*', (route) =>
      route.request().url().startsWith(f.origin) ? route.continue() : route.abort(),
    );
    await page.goto(f.origin + '/probe');
    await page.locator('#bad').click();
    await page.waitForFunction(() => document.documentElement.dataset.nodeFrontend === 'ready');
    // Trigger a violation after the parent binds its script-disabled child.
    await page.locator('#profile').evaluate((frame) => {
      const image = frame.contentDocument.createElement('img');
      image.src = 'https://blocked.test/secret?token=SECRET';
      frame.contentDocument.body.append(image);
    });
    for (let i = 0; i < 100 && !f.records.some((r) => r.context === 'profile'); i++)
      await new Promise((resolve) => setTimeout(resolve, 25));
    assert.ok(f.records.some((r) => r.context === 'profile' && r.directive === 'img-src'));
    for (let i = 0; i < 100 && !f.records.some((r) => r.directive === 'script-src-attr'); i++)
      await new Promise((resolve) => setTimeout(resolve, 25));
    assert.ok(f.records.some((r) => r.directive === 'script-src-attr'));
    assert.equal(await page.evaluate(() => window.executed), undefined);
    assert.equal(await page.locator('#profile').getAttribute('sandbox'), 'allow-same-origin');
    assert.ok(!JSON.stringify(f.records).includes('SECRET'));
  },
);
