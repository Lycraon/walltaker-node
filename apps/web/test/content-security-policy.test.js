import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { parseDocument, DomUtils } from 'htmlparser2';
import { createApp } from '../src/app.js';
import { createRoutes } from '../src/routes.js';
import { nativeAssets, assetUrl } from '../src/native-assets.js';
import { contentSecurityPolicy } from '../src/content-security-policy.js';

const nonceFrom = (response) =>
  /script-src 'nonce-([^']+)'/.exec(response.headers.get('content-security-policy'))?.[1];
async function fixture(t) {
  const config = {
    baseUrl: 'http://localhost',
    secretKeyBase: 'csp-tests',
    backendUrl: 'http://localhost',
    allowedHosts: ['127.0.0.1', 'localhost'],
  };
  const router = createRoutes();
  const requests = [];
  const { assets } = await nativeAssets();
  const bootstrap = assetUrl(assets, 'application.js');
  const document = (ctx, content, extraHead = '') => `<!doctype html><html><head>
    <meta charset="utf-8"><meta name="csp-nonce" content="${ctx.cspNonce}"><meta name="action-cable-url" content="/cable">
    <script nonce="${ctx.cspNonce}" data-turbo-eval="false" data-turbo-track="reload" type="module" src="${bootstrap}"></script>
    <script nonce="${ctx.cspNonce}" data-turbo-eval="false" src="/csp-probe.js"></script>${extraHead}</head><body>${content}</body></html>`;
  const send = (ctx, body) => ctx.send(200, body, { 'content-type': 'text/html' });
  router.add(
    'GET',
    '/csp-start',
    (ctx) =>
      send(
        ctx,
        document(
          ctx,
          `
    <a id="visit" href="/csp-next">Next</a><a id="guide" href="/help/client_guide">Guide</a>
    <button id="handler" onclick="window.handlerRan=true">Handler</button>
    <a id="js-url" href="javascript:window.urlRan=true">URL</a>
    <script>window.inlineRan=true</script><script src="/csp-untrusted.js"></script>
    <img src="/missing-image" onerror="window.imageHandlerRan=true">
    <img id="proxy-image" src="/e621-media?token=fixture">
    <div id="stream-target"></div>
    <turbo-cable-stream-source channel="Turbo::StreamsChannel" signed-stream-name="fixture"></turbo-cable-stream-source>
    <turbo-frame id="test-frame" src="/csp-frame"></turbo-frame>
  `,
          '<base href="https://attacker.invalid/">',
        ),
      ),
    { public: true },
  );
  router.add(
    'GET',
    '/csp-next',
    (ctx) =>
      send(
        ctx,
        document(
          ctx,
          `
    <h1 id="next">Next</h1><a id="guide" href="/help/client_guide">Guide</a><script>window.navigationRan=true</script>
  `,
          '<script src="/csp-untrusted.js?head"></script>',
        ),
      ),
    { public: true },
  );
  router.add(
    'GET',
    '/csp-frame',
    (ctx) =>
      send(
        ctx,
        '<turbo-frame id="test-frame"><span id="frame-loaded">Frame</span><script>window.frameRan=true</script></turbo-frame>',
      ),
    { public: true },
  );
  router.add(
    'GET',
    '/csp-embed',
    (ctx) => {
      ctx.csp = { ancestors: 'public' };
      send(ctx, document(ctx, '<h1 id="embedded">Embedded</h1>'));
    },
    { public: true },
  );
  router.add(
    'GET',
    '/csp-untrusted.js',
    (ctx) => {
      requests.push(ctx.req.url);
      ctx.send(200, 'window.externalRan=true', { 'content-type': 'text/javascript' });
    },
    { public: true },
  );
  router.add(
    'GET',
    '/csp-probe.js',
    (ctx) =>
      ctx.send(
        200,
        `
    window.documentIdentity ||= Math.random();
    window.probeErrors = [];
    try { eval('window.evalRan=true'); } catch(error) { window.probeErrors.push(error.name); }
    try { new Function('window.functionRan=true')(); } catch(error) { window.probeErrors.push(error.name); }
  `,
        { 'content-type': 'text/javascript' },
      ),
    { public: true },
  );
  router.add(
    'GET',
    '/e621-media',
    (ctx) =>
      ctx.send(
        200,
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZKZkAAAAASUVORK5CYII=',
          'base64',
        ),
        { 'content-type': 'image/png' },
      ),
    { public: true },
  );
  const backend = async (group, op) => {
    if (group === 'browser' && op === 'context')
      return { user: null, csrf_token: 'test', flags: {}, graph: {} };
    if (group === 'browser' && op === 'site-clients') return { clients: [] };
    if (group === 'activity') return { visit: { id: 1 } };
    throw Error('Unexpected ' + group + '/' + op);
  };
  const server = http.createServer(createApp(config, { router, backend, logger: { error() {} } }));
  const connections = new Set();
  server.on('connection', (socket) => {
    connections.add(socket);
    socket.once('close', () => connections.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        for (const socket of connections) socket.destroy();
      }),
  );
  const base = 'http://127.0.0.1:' + server.address().port;
  return {
    base,
    server,
    requests,
    get: (path, options = {}) => fetch(base + path, { redirect: 'manual', ...options }),
  };
}

test('document CSP uses unpredictable request nonces on trusted scripts and protects errors and HEAD responses', async (t) => {
  const { get } = await fixture(t);
  const nonces = new Set();
  for (const path of [
    '/login',
    '/help/client_guide',
    '/help/deprecated_client_guide',
    '/not-found',
    '/login',
  ]) {
    const response = await get(path, { headers: { 'x-csp-nonce': 'attacker-controlled' } });
    const policy = response.headers.get('content-security-policy');
    const nonce = nonceFrom(response);
    assert.equal(Buffer.from(nonce, 'base64').length, 32);
    assert.ok(!nonces.has(nonce));
    nonces.add(nonce);
    assert.match(policy, /script-src 'nonce-[^']+' 'strict-dynamic'; script-src-attr 'none'/);
    assert.doesNotMatch(policy, /script-src[^;]*'unsafe-(?:inline|eval)'/);
    for (const directive of [
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ])
      assert.ok(policy.includes(directive));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const scripts = DomUtils.findAll(
      (node) => node.name === 'script',
      parseDocument(await response.text()).children,
    );
    for (const script of scripts) {
      assert.equal(script.attribs.nonce, nonce);
      assert.equal(script.attribs['data-turbo-eval'], 'false');
      assert.ok(script.attribs.src, 'templates must not require inline JavaScript');
    }
  }
  const head = await get('/login', { method: 'HEAD' });
  assert.ok(nonceFrom(head));
  assert.equal(await head.text(), '');
  assert.ok(!nonces.has(nonceFrom(head)));
});

test('policy scopes sockets and framing exceptions without relaxing script restrictions', () => {
  const policy = contentSecurityPolicy('test', 'https://walltaker.example:8443');
  assert.match(policy, /connect-src 'self' wss:\/\/walltaker.example:8443;/);
  assert.doesNotMatch(policy, /api\.(?:iconify\.design|simplesvg\.com|unisvg\.com)/);
  assert.doesNotMatch(policy, /connect-src[^;]*(?: https:;| wss:;| ws:;|\*)/);
  assert.match(policy, /frame-src 'self';/);
  const profile = contentSecurityPolicy('test', 'https://walltaker.example', {
    profile: true,
    ancestors: 'self',
  });
  assert.match(profile, /frame-src 'self';/);
  const embed = contentSecurityPolicy('test', 'https://walltaker.example', { ancestors: 'public' });
  assert.match(embed, /frame-ancestors \*;/);
  for (const value of [policy, profile, embed])
    assert.match(value, /script-src 'nonce-test' 'strict-dynamic'/);
});

test(
  'CSP blocks script injection and eval while Turbo, Stimulus, streams, sockets and media remain functional',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const { chromium } = await import('playwright-core');
    const { WebSocketServer } = await import('ws');
    const { base, server, get, requests } = await fixture(t);
    let connections = 0;
    const sockets = new WebSocketServer({ server, path: '/cable' });
    sockets.on('connection', (socket) => {
      connections++;
      socket.send(JSON.stringify({ type: 'welcome' }));
      socket.on('message', (bytes) => {
        const message = JSON.parse(bytes);
        if (message.command !== 'subscribe') return;
        socket.send(JSON.stringify({ identifier: message.identifier, type: 'confirm_subscription' }));
        socket.send(
          JSON.stringify({
            identifier: message.identifier,
            message:
              '<turbo-stream action="update" target="stream-target"><template><span id="stream-loaded">Stream</span><script>window.streamRan=true</script><script src="/csp-untrusted.js?stream"></script></template></turbo-stream>',
          }),
        );
      });
    });
    t.after(() => {
      for (const socket of sockets.clients) socket.terminate();
      sockets.close();
    });
    const browser = await chromium.launch({
      executablePath: process.env.WALLTAKER_TEST_BROWSER,
      headless: true,
      args: ['--no-sandbox'],
    });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    await page.addInitScript(() => {
      localStorage.setItem('age', 'true');
      window.policyViolations = [];
      addEventListener('securitypolicyviolation', (event) =>
        window.policyViolations.push(event.effectiveDirective),
      );
    });
    // Keep third-party assets deterministic while exercising actual CSP trust.
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(base)) return route.continue();
      if (url.startsWith('https://cdnjs.cloudflare.com/ajax/libs/highlight.js/'))
        return route.fulfill({ body: '', contentType: 'text/javascript' });
      return route.abort();
    });
    await page.goto(base + '/csp-start');
    await page.waitForFunction(() => document.documentElement.dataset.nodeFrontend === 'ready');
    await page.locator('#frame-loaded').waitFor();
    await page.locator('#stream-loaded').waitFor();
    await page.locator('#handler').click();
    await page.locator('#js-url').click();
    const identity = await page.evaluate(() => window.documentIdentity);
    assert.equal(await page.evaluate(() => document.baseURI), base + '/csp-start');
    assert.ok(
      await page.locator('#proxy-image').evaluate((image) => image.complete && image.naturalWidth === 1),
    );
    assert.ok(connections > 0);
    assert.deepEqual(await page.evaluate(() => window.probeErrors), ['EvalError', 'EvalError']);
    assert.ok((await page.evaluate(() => window.policyViolations)).includes('script-src-attr'));
    await page.locator('#visit').click();
    await page.locator('#next').waitFor();
    assert.equal(
      await page.evaluate(() => window.documentIdentity),
      identity,
      'Turbo must retain the document across visits',
    );
    for (const name of [
      'inlineRan',
      'externalRan',
      'handlerRan',
      'imageHandlerRan',
      'urlRan',
      'evalRan',
      'functionRan',
      'frameRan',
      'streamRan',
      'navigationRan',
    ])
      assert.equal(await page.evaluate((name) => window[name], name), undefined, name);
    assert.deepEqual(requests, []);
    // The complete policy also permits wallpaper documents in an external parent.
    const parent = http.createServer((_req, response) =>
      response.end(`<iframe src="${base}/csp-embed"></iframe>`),
    );
    await new Promise((resolve) => parent.listen(0, '127.0.0.1', resolve));
    t.after(
      () =>
        new Promise((resolve) => {
          parent.close(resolve);
          parent.closeAllConnections();
        }),
    );
    await page.unroute('**/*');
    await page.goto('http://127.0.0.1:' + parent.address().port);
    await page.frameLocator('iframe').locator('#embedded').waitFor();
    assert.match(
      (await get('/csp-embed')).headers.get('content-security-policy'),
      /script-src 'nonce-[^']+' 'strict-dynamic'/,
    );
  },
);

test(
  'guide highlighting loads after Turbo navigation under nonce CSP',
  { skip: !process.env.WALLTAKER_TEST_CDN_BROWSER },
  async (t) => {
    const { chromium } = await import('playwright-core');
    const { base } = await fixture(t);
    const browser = await chromium.launch({
      executablePath: process.env.WALLTAKER_TEST_CDN_BROWSER,
      headless: true,
      args: ['--no-sandbox'],
    });
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.addInitScript(() => {
      localStorage.setItem('age', 'true');
      window.scriptViolations = [];
      addEventListener('securitypolicyviolation', (event) => {
        if (event.effectiveDirective.startsWith('script-src')) window.scriptViolations.push(event.blockedURI);
      });
    });
    await page.goto(base + '/login');
    await page.waitForFunction(() => document.documentElement.dataset.nodeFrontend === 'ready');
    await page.evaluate(() => {
      window.navigationMarker = 'retained';
      const link = document.createElement('a');
      link.id = 'turbo-guide';
      link.href = '/help/client_guide';
      link.textContent = 'Guide';
      document.body.append(link);
    });
    await page.locator('#turbo-guide').click();
    await page.locator('[data-controller="code-highlight"] code.hljs').first().waitFor({ timeout: 30000 });
    assert.equal(await page.evaluate(() => window.navigationMarker), 'retained');
    assert.deepEqual(await page.evaluate(() => window.scriptViolations), []);
  },
);
