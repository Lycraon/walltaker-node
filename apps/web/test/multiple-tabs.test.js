import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { createApp } from '../src/app.js';
import { Router } from '../src/router.js';
import { nativeAssets, assetUrl } from '../src/native-assets.js';

async function waitFor(predicate) {
  const deadline = Date.now() + 15000;
  while (!predicate() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(predicate(), 'expected gateway activity within fifteen seconds');
}

async function fixture(t) {
  const { chromium } = await import('playwright-core');
  const assetConfig = { assetsDirectory: process.env.NODE_WEB_ASSET_DIR };
  const { assets } = await nativeAssets(assetConfig);
  const router = new Router();
  const state = { sockets: [], lookups: 0 };
  router.add(
    'GET',
    '/tabs',
    (ctx) =>
      ctx.send(
        200,
        `<!doctype html><html><head>
    <meta name="csp-nonce" content="${ctx.cspNonce}"><meta name="action-cable-url" content="/cable">
    <script nonce="${ctx.cspNonce}" type="module" src="${assetUrl(assets, 'application.js')}"></script>
    </head><body>
    <div id="presence" data-controller="presence" data-presence-id-value="${Number(ctx.query.link) || 1}"></div>
    <turbo-cable-stream-source channel="Turbo::StreamsChannel" signed-stream-name="fixture"></turbo-cable-stream-source>
    <div id="live"></div><div id="mentions">${'<a data-controller="user-reference">Bob</a>'.repeat(30)}</div>
    <div id="controllers"></div></body></html>`,
        { 'content-type': 'text/html' },
      ),
    { public: true },
  );
  router.add(
    'GET',
    '/api/users/Bob.json',
    async (ctx) => {
      state.lookups++;
      await new Promise((resolve) => setTimeout(resolve, 50));
      ctx.send(200, JSON.stringify({ online: true, flair: 'Hello', set_count: 80 }), {
        'content-type': 'application/json',
      });
    },
    { public: true },
  );
  const server = http.createServer(
    createApp({ ...assetConfig, baseUrl: 'http://localhost', secretKeyBase: 'tabs-test', backendUrl: 'http://localhost' }, { router }),
  );
  const sockets = new WebSocketServer({ server, path: '/cable' });
  sockets.on('connection', (socket) => {
    const entry = { socket, subscriptions: new Set(), views: [] };
    state.sockets.push(entry);
    socket.send(JSON.stringify({ type: 'welcome' }));
    socket.on('message', (bytes) => {
      const message = JSON.parse(bytes);
      if (message.command === 'subscribe') {
        entry.subscriptions.add(message.identifier);
        socket.send(JSON.stringify({ identifier: message.identifier, type: 'confirm_subscription' }));
      } else if (message.command === 'unsubscribe') entry.subscriptions.delete(message.identifier);
      else if (message.command === 'message') entry.views.push(JSON.parse(message.data));
    });
  });
  const pingTimer = setInterval(() => {
    for (const socket of sockets.clients)
      if (socket.readyState === 1) socket.send(JSON.stringify({ type: 'ping', message: Date.now() / 1000 }));
  }, 1000);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let browser;
  t.after(async () => {
    await browser?.close();
    clearInterval(pingTimer);
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  browser = await chromium.launch({
    executablePath: process.env.WALLTAKER_TEST_BROWSER,
    headless: true,
    args: ['--no-sandbox'],
  });
  const context = await browser.newContext();
  const base = `http://127.0.0.1:${server.address().port}`;
  const errors = [];
  const open = async (link) => {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error' && /Error (?:connecting|disconnecting) controller/.test(message.text()))
        errors.push(message.text());
    });
    await page.goto(`${base}/tabs?link=${link}`);
    await page.waitForFunction(() => document.documentElement.dataset.nodeFrontend === 'ready');
    await page.locator('turbo-cable-stream-source[connected]').waitFor({ state: 'attached' });
    await page.waitForFunction(
      () => [...document.querySelectorAll('#mentions .flair')].filter((el) => el.textContent === 'Hello').length === 30,
    );
    return page;
  };
  return { state, open, errors };
}

const browserOptions = { skip: !process.env.WALLTAKER_TEST_BROWSER, timeout: 30000 };
test(
  'each tab shares one socket for presence and streams, retaining independent views and reconnecting',
  browserOptions,
  async (t) => {
    const { state, open, errors } = await fixture(t);
    const pages = await Promise.all([
      open(1),
      open(2),
      open(3),
    ]);
    await Promise.all(pages.map((page) => page.waitForFunction(() => window.webPresenceConsumer?.viewedLinkId)));
    await waitFor(
      () => state.sockets.filter((entry) => entry.views.some((view) => view.action === 'view_link')).length === 3,
    );
    assert.equal(state.sockets.length, 3, 'one socket per tab');
    assert.deepEqual(
      state.sockets.map((entry) => entry.views.find((view) => view.action === 'view_link')?.link_id).sort(),
      [
        1,
        2,
        3,
      ],
    );
    const broadcast = (text) => {
      for (const entry of state.sockets)
        for (const identifier of entry.subscriptions)
          if (JSON.parse(identifier).channel === 'Turbo::StreamsChannel' && entry.socket.readyState === 1)
            entry.socket.send(
              JSON.stringify({
                identifier,
                message: `<turbo-stream action="update" target="live"><template>${text}</template></turbo-stream>`,
              }),
            );
    };
    broadcast('First update');
    await Promise.all(
      pages.map((page) => page.waitForFunction(() => document.querySelector('#live').textContent === 'First update')),
    );
    state.sockets[0].socket.terminate();
    await Promise.all(
      pages.map((page) =>
        page.waitForFunction(() => document.querySelector('turbo-cable-stream-source').hasAttribute('connected')),
      ),
    );
    // Wait for Action Cable's connection monitor to restore the terminated socket.
    await pages[0].waitForFunction(() => window.webPresenceConsumer.consumer.connection.isOpen());
    await waitFor(
      () => state.sockets.length === 4 && state.sockets[3].views.some((view) => view.action === 'view_link'),
    );
    broadcast('After reconnect');
    await Promise.all(
      pages.map((page) =>
        page.waitForFunction(() => document.querySelector('#live').textContent === 'After reconnect'),
      ),
    );
    await pages[0].close();
    broadcast('Other tabs remain live');
    await Promise.all(
      pages
        .slice(1)
        .map((page) =>
          page.waitForFunction(() => document.querySelector('#live').textContent === 'Other tabs remain live'),
        ),
    );
    assert.deepEqual(errors, []);
  },
);

test('repeated mentions share pending lookups and later renders fetch fresh status', browserOptions, async (t) => {
  const { state, open, errors } = await fixture(t);
  const page = await open(1);
  assert.equal(state.lookups, 1, 'thirty simultaneous mentions use one lookup');
  await page.evaluate(() => {
    document.querySelector('#mentions').innerHTML = '<a data-controller="user-reference">Bob</a>';
  });
  await page.waitForFunction(() => document.querySelector('#mentions .flair')?.textContent === 'Hello');
  assert.equal(state.lookups, 2, 'completed results are not cached');
  assert.deepEqual(errors, []);
});

test('replacing notification and comment controllers releases document event handlers', browserOptions, async (t) => {
  const { open, errors } = await fixture(t);
  const page = await open(1);
  await page.evaluate(() => (window.retiredCallbacks = 0));
  for (let i = 0; i < 15; i++) {
    await page.evaluate(() => {
      document.querySelector('#controllers').innerHTML = `
        <div data-controller="notifications"><button data-notifications-target="trigger">Bell</button>
        <div data-notifications-target="popover"></div></div>
        <div data-controller="comments-sidebar"><span data-comments-sidebar-target="badge"></span></div>`;
    });
    await page.waitForFunction(() =>
      [
        'notifications',
        'comments-sidebar',
      ].every((name) =>
        window.Stimulus.getControllerForElementAndIdentifier(
          document.querySelector(`[data-controller="${name}"]`),
          name,
        ),
      ),
    );
    await page.evaluate(() => {
      const notifications = window.Stimulus.getControllerForElementAndIdentifier(
        document.querySelector('[data-controller="notifications"]'),
        'notifications',
      );
      const comments = window.Stimulus.getControllerForElementAndIdentifier(
        document.querySelector('[data-controller="comments-sidebar"]'),
        'comments-sidebar',
      );
      notifications.close = () => window.retiredCallbacks++;
      comments.hidden = false;
      comments.setHidden = () => window.retiredCallbacks++;
      document.querySelector('#controllers').replaceChildren();
    });
    await page.waitForFunction(
      () =>
        !window.Stimulus.controllers.some((controller) =>
          [
            'notifications',
            'comments-sidebar',
          ].includes(controller.identifier),
        ),
    );
    await page.evaluate(() => {
      document.body.click();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
  }
  assert.equal(await page.evaluate(() => window.retiredCallbacks), 0);
  assert.deepEqual(errors, []);
});
