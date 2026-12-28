import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fixture } from './fixtures/dashboard-fixture.js';
const headers = { accept: 'application/json', 'x-walltaker-view': 'shell' };
const post = (fields = {}, token = 'valid') => ({
  method: 'POST',
  headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ authenticity_token: token, ...fields }),
});

test('standalone pilots omit Hotwire assets/markup, project private shell state and retain independent rollback and legacy pages', async (t) => {
  const f = await fixture(t, { angularShell: true });
  for (const path of ['/', '/users/Alice/history', '/users/Alice/sets']) {
    const html = await (await f.get(path)).text();
    assert.match(html, /<walltaker-app data-state=/);
    assert.match(html, /angular-app\.[a-f0-9]{20}\.js/);
    assert.doesNotMatch(
      html,
      /<turbo-frame|<turbo-cable-stream-source|data-controller=|application\.[a-f0-9]+\.js|PRIVATE-/,
    );
  }
  const legacy = await (await f.get('/login')).text();
  assert.match(legacy, /application\.[a-f0-9]+\.js/);
  assert.doesNotMatch(legacy, /<walltaker-app/);
  const before = f.state.calls.filter((c) => c.group === 'activity').length;
  const response = await f.get('/frontend/shell', { headers }),
    data = await response.json();
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('vary'), /X-Walltaker-View/);
  assert.equal(data.kind, 'shell');
  assert.equal(data.viewer.username, 'Alice');
  assert.equal(data.streams.length, 3);
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE-|password_digest|api_key|"graph"/);
  assert.equal(f.state.calls.filter((c) => c.group === 'activity').length, before);
  assert.equal((await f.get('/frontend/shell')).status, 404);
  const rollback = await fixture(t, { angularShell: false });
  assert.match(await (await rollback.get('/')).text(), /application\.[a-f0-9]+\.js/);
  assert.doesNotMatch(await (await rollback.get('/users/Alice/history')).text(), /<walltaker-app/);
  assert.equal((await rollback.get('/frontend/shell', { headers })).status, 404);
  f.state.viewer = null;
  const anonymous = await (await f.get('/frontend/shell', { headers })).json();
  assert.equal(anonymous.viewer, null);
  assert.deepEqual(anonymous.notifications, []);
  assert.equal(anonymous.streams.length, 2);
  assert.equal(anonymous.footer.admin, false);
});

test('shell writes retain CSRF, session actor and surrender authorization; legacy mascot responses remain streams', async (t) => {
  const f = await fixture(t, { angularShell: true });
  assert.equal((await f.get('/api/mascot/next', post({}, 'bad'))).status, 422);
  assert.equal(f.state.calls.filter((c) => c.group === 'accounts').length, 0);
  let data = await (await f.get('/api/mascot/next', post())).json();
  assert.equal(data.mascot.key, 'warren');
  const call = f.state.calls.find((c) => c.group === 'accounts');
  assert.equal(call.input.actor_id, 7);
  assert.match(call.input.request_key, /^web:/);
  assert.equal((await (await f.get('/api/pervert/toggle', post())).json()).mascot.perverted, true);
  f.state.notifications = [
    { id: 1, text: 'Private notification', notification_type: 5, created_at: '2026-12-01T12:00:00Z' },
  ];
  data = await (await f.get('/notifications', post({ _method: 'delete' }))).json();
  assert.deepEqual(data.notifications, []);
  f.state.surrendered = true;
  assert.equal((await f.get('/api/mascot/next', post())).headers.get('location'), '/surrender');
  f.state.surrendered = false;
  const stream = await f.get('/api/mascot/next', {
    ...post(),
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/vnd.turbo-stream.html' },
  });
  assert.match(await stream.text(), /<turbo-stream/);
  f.state.viewer = null;
  assert.equal((await f.get('/api/pervert/toggle', post())).headers.get('location'), '/login');
});

async function browserPage(t, f, { age = true } = {}) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({
    executablePath: process.env.WALLTAKER_TEST_BROWSER,
    headless: true,
    args: ['--no-sandbox'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 1000 } });
  page.setDefaultTimeout(15000);
  await page.addInitScript(() => {
    // Keep the external icon provider offline while preserving its geometry.
    customElements.define(
      'ion-icon',
      class extends HTMLElement {
        connectedCallback() {
          this.style.display = 'inline-block';
          this.style.width = '1em';
          this.style.height = '1em';
        }
      },
    );
  });
  if (age) await page.addInitScript(() => localStorage.setItem('age', 'true'));
  await page.route('**/*', (route) => {
    const r = route.request();
    if (r.resourceType() === 'image')
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="150"/>',
      });
    if (r.resourceType() === 'media' || /\.(?:mp3|wav|ogg|mp4|webm)(?:[?#]|$)/i.test(r.url())) return route.abort();
    return new URL(r.url()).origin === f.base ? route.continue() : route.abort();
  });
  const sockets = [],
    changed = new Set();
  await page.routeWebSocket('**/cable', (socket) => {
    const entry = { socket, ids: new Set(), closed: false };
    sockets.push(entry);
    socket.send(JSON.stringify({ type: 'welcome' }));
    const ping = setInterval(() => {
      if (!entry.closed) socket.send(JSON.stringify({ type: 'ping', message: Math.floor(Date.now() / 1000) }));
    }, 1000);
    socket.onClose(() => {
      entry.closed = true;
      entry.ids.clear();
      clearInterval(ping);
      changed.forEach((fn) => fn());
    });
    socket.onMessage((wire) => {
      const message = JSON.parse(String(wire));
      if (message.command === 'subscribe') {
        entry.ids.add(message.identifier);
        socket.send(JSON.stringify({ identifier: message.identifier, type: 'confirm_subscription' }));
      }
      if (message.command === 'unsubscribe') entry.ids.delete(message.identifier);
      changed.forEach((fn) => fn());
    });
    t.after(() => clearInterval(ping));
  });
  const find = (signed) =>
    sockets
      .filter((s) => !s.closed)
      .flatMap((s) => [...s.ids].map((id) => ({ entry: s, id, params: JSON.parse(id) })))
      .find((s) => s.params.signed_stream_name === signed);
  const ready = (signed) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        changed.delete(check);
        reject(new Error('Cable subscription did not connect.'));
      }, 10000);
      function check() {
        if (find(signed)) {
          clearTimeout(timer);
          changed.delete(check);
          resolve();
        }
      }
      changed.add(check);
      check();
    });
  return {
    page,
    sockets,
    ready,
    push: async (signed, html) => {
      await ready(signed);
      const found = find(signed);
      found.entry.socket.send(JSON.stringify({ identifier: found.id, message: html }));
    },
  };
}

test(
  'Angular-only shell handles age, notifications, mascot controls, direct live updates and reconnects without Hotwire',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const f = await fixture(t, { angularShell: true }),
      b = await browserPage(t, f, { age: false }),
      { page } = b,
      errors = [],
      requests = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => requests.push(r.url()));
    f.state.notifications = [
      { id: 1, text: 'First notification', notification_type: 5, created_at: '2026-12-01T12:00:00Z' },
    ];
    await page.goto(f.base + '/');
    await page.locator('walltaker-app[data-angular-shell=ready]').waitFor();
    await page.locator('walltaker-dashboard[data-angular-dashboard=ready]').waitFor();
    await page.locator('dialog[open]').getByRole('button', { name: 'I am over the age of 18.', exact: true }).click();
    assert.equal(await page.evaluate(() => localStorage.getItem('age')), 'true');
    assert.deepEqual(
      await page.evaluate(() => ({
        turbo: typeof window.Turbo,
        stimulus: typeof window.Stimulus,
        frames: document.querySelectorAll('turbo-frame,turbo-cable-stream-source,[data-controller]').length,
      })),
      { turbo: 'undefined', stimulus: 'undefined', frames: 0 },
    );
    assert.equal(
      requests.some((url) => /\/application\.[a-f0-9]+\.js/.test(url)),
      false,
    );
    await page.getByRole('button', { name: 'Notifications', exact: true }).click();
    await page.getByText('First notification', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.notifications__popover').getAttribute('data-open'), 'false');
    await page.getByRole('button', { name: 'Next mascot', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#mascot_picker em').textContent === 'Warren');
    await page.getByRole('button', { name: 'Naughty toggle', exact: true }).click();
    await page.waitForFunction(() => document.documentElement.classList.contains('currently-perverted'));
    assert.equal(f.state.calls.filter((c) => c.group === 'accounts').length, 2);
    await page.getByRole('button', { name: 'Join our Discord', exact: true }).click();
    await page.locator('dialog[open]').waitFor();
    await page.getByRole('button', { name: 'Close Discord dialog', exact: true }).click();
    assert.equal(await page.locator('dialog[open]').count(), 0);
    const shell = await (await page.request.get(f.base + '/frontend/shell', { headers })).json();
    const dashboard = await (
      await page.request.get(f.base + '/', { headers: { accept: 'application/json', 'x-walltaker-view': 'dashboard' } })
    ).json();
    f.state.notifications.push({
      id: 2,
      text: 'Live notification',
      notification_type: 7,
      created_at: '2026-12-01T12:00:00Z',
    });
    await b.push(
      shell.streams.find((s) => s.kind === 'state').signedStream,
      '<turbo-stream action="replace" target="header_notifications"><template><p>Wrong HTML</p></template></turbo-stream>',
    );
    await page.waitForFunction(() =>
      document.querySelector('.notifications__popover').textContent.includes('Live notification'),
    );
    await page.getByRole('button', { name: 'Notifications', exact: true }).click();
    await page.getByRole('button', { name: 'Delete All', exact: true }).click();
    await page.getByText('No notifications yet.', { exact: true }).waitFor();
    assert.equal(f.state.calls.filter((c) => c.op === 'notifications-clear').length, 1);
    await b.push(
      shell.streams.find((s) => s.kind === 'chyron').signedStream,
      '<turbo-stream action="update" target="chyron"><template><a href="javascript:alert(1)"><div class="chyron"><div>WTN</div><div>Live story</div></div></a></template></turbo-stream>',
    );
    await page.locator('#chyron').getByText('Live story', { exact: true }).waitFor();
    assert.equal(await page.locator('#chyron a').getAttribute('href'), '/news_room/index');
    await b.push(
      shell.streams.find((s) => s.kind === 'flashes').signedStream,
      '<turbo-stream action="append" target="flashes"><template><div id="flash-notice"><div class="flash flash--success">Hello<script>window.injected=true</script></div></div></template></turbo-stream>',
    );
    await page.locator('#flash-notice').waitFor();
    assert.equal(await page.evaluate(() => window.injected), undefined);
    assert.equal(await page.locator('#flashes script').count(), 0);
    f.state.dashboard.online = 42;
    await b.push(
      dashboard.streams[0].signedStream,
      '<turbo-stream action="replace" target="recent_posts"><template><p>Wrong HTML</p></template></turbo-stream>',
    );
    await page.waitForFunction(() => document.querySelector('.dashboard__online__content').textContent === '42');
    assert.equal(await page.getByText('Wrong HTML').count(), 0);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
    f.state.dashboard.online = 73;
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await page.waitForFunction(() => document.querySelector('.dashboard__online__content').textContent === '73');
    assert.ok(b.sockets.length >= 2);
    f.state.dashboard.online = 82;
    await b.push(
      dashboard.streams[0].signedStream,
      '<turbo-stream action="replace" target="recent_posts"><template></template></turbo-stream>',
    );
    await page.waitForFunction(() => document.querySelector('.dashboard__online__content').textContent === '82');
    const active = b.sockets.filter((s) => !s.closed);
    assert.equal(active.length, 1);
    assert.equal([...active[0].ids].map(JSON.parse).filter((id) => id.channel === 'WebPresenceChannel').length, 1);
    assert.deepEqual(errors, []);
  },
);

test(
  'history pilots load no legacy bundle and can navigate to legacy pages; shell failures preserve controls and writes are not retried',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const f = await fixture(t, { angularShell: true }),
      { page } = await browserPage(t, f);
    await page.goto(f.base + '/users/Alice/history');
    await page.locator('walltaker-app[data-angular-shell=ready]').waitFor();
    await page.locator('walltaker-profiles[data-angular-profiles=ready]').waitFor();
    assert.equal(await page.evaluate(() => typeof window.Turbo), 'undefined');
    assert.equal(await page.getByAltText('Wallpaper 1').count(), 1);
    await page.route('**/api/mascot/next', (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Controls unavailable.' }),
      }),
    );
    await page.getByRole('button', { name: 'Next mascot', exact: true }).click();
    await page.getByText('Controls unavailable.', { exact: false }).waitFor();
    assert.equal(await page.locator('#mascot_picker em').textContent(), 'Ki');
    assert.equal(f.state.calls.filter((c) => c.op === 'mascot').length, 0);
    await page.getByRole('button', { name: 'Refresh site controls', exact: true }).click();
    await page.getByRole('alert').waitFor({ state: 'detached' });
    await page.locator('header a[href="/logout"]').getAttribute('href');
    await page.goto(f.base + '/login');
    assert.ok(await page.locator('script[src*="/application."]').count());
    await page.waitForFunction(() => !!window.Turbo);
    await page.evaluate(() => window.Turbo.visit('/users/Alice/history'));
    await page.locator('walltaker-app[data-angular-shell=ready]').waitFor();
    assert.equal(await page.evaluate(() => typeof window.Turbo), 'undefined');
  },
);

test(
  'standalone shell matches the existing shared layout and pilot content across themes, viewports and shared control states',
  { skip: !process.env.WALLTAKER_TEST_BROWSER },
  async (t) => {
    const fs = [await fixture(t, { angularShell: false }), await fixture(t, { angularShell: true })],
      bs = [await browserPage(t, fs[0]), await browserPage(t, fs[1])];
    const folder = '/tmp/walltaker-angular-shell-parity';
    await mkdir(folder, { recursive: true });
    const selectors = [
      'header',
      '.header__inner',
      'header h1',
      '.user-tools',
      '.user-tools > a',
      '#header_notifications',
      '.notification-bell',
      '.hang',
      '#mascot_picker',
      '#mascot_picker button',
      '#mascot_picker em',
      '#flashes',
      'main',
      '.dashboard',
      '.dashboard > div',
      '.task-tools',
      '.past-link-posts',
      'footer',
      '.notifications__popover[data-open=true]',
      '.notifications__popover[data-open=true] .notification',
      '.notifications__popover[data-open=true] button',
      'dialog[open]',
      'dialog[open] h4',
      'dialog[open] > p',
      'dialog[open] .modal__buttons',
      'dialog[open] .modal__buttons > *',
      '.surrender-status',
    ];
    const differences = [],
      snapshots = [];
    for (const width of [1440, 390])
      for (const theme of ['light', 'dark'])
        for (const scenario of [
          'signed-in',
          'anonymous',
          'notifications',
          'discord',
          'delegated',
          'pending',
          'active',
          'revoked',
          'history',
        ]) {
          const pair = [];
          for (let i = 0; i < 2; i++) {
            const f = fs[i],
              { page } = bs[i];
            f.state.viewer = scenario === 'anonymous' ? null : f.state.owner;
            f.state.delegated = scenario === 'delegated' ? { controller_user_id: 8 } : null;
            f.state.ownedSurrender = ['pending', 'active', 'revoked'].includes(scenario)
              ? {
                  id: 91,
                  user_id: 7,
                  controller_user_id: 8,
                  expires_at: '2030-01-01T00:00:00Z',
                  pending: scenario === 'pending',
                  logged_in: scenario === 'active',
                  current_page: '/browse',
                }
              : null;
            f.state.validSurrender = scenario !== 'revoked';
            f.state.notifications =
              scenario === 'notifications'
                ? [{ id: 1, text: 'A notification', notification_type: 5, created_at: '2026-12-01T12:00:00Z' }]
                : [];
            await page.setViewportSize({ width, height: 1000 });
            await page.goto(f.base + (scenario === 'history' ? '/users/Alice/history' : '/'), {
              waitUntil: 'domcontentloaded',
            });
            await page.locator('html[data-node-frontend=ready]').waitFor();
            if (i) await page.locator('walltaker-app[data-angular-shell=ready]').waitFor();
            if (!['history', 'anonymous'].includes(scenario))
              await page.locator('#dashboard-changes-chart canvas').waitFor();
            if (scenario === 'notifications') await page.locator('.notification-bell').click();
            if (scenario === 'discord') {
              await page.locator('.hang > div').click();
              await page.locator('dialog[open]').waitFor();
            }
            await page.evaluate(async (theme) => {
              document.documentElement.classList.remove('force-light', 'force-dark');
              document.documentElement.classList.add('force-' + theme);
              document.activeElement?.blur();
              await document.fonts.ready;
              await Promise.all(
                [...document.querySelectorAll('dialog[open]')]
                  .flatMap((d) => d.getAnimations())
                  .filter((a) => a.effect.getTiming().iterations !== Infinity)
                  .map((a) => a.finished.catch(() => {})),
              );
              await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            }, theme);
            const snapshot = await page.evaluate(
              (selectors) =>
                Object.fromEntries(
                  selectors.map((s) => [
                    s,
                    [...document.querySelectorAll(s)]
                      .filter((e) => e.getClientRects().length)
                      .map((e) => {
                        const r = e.getBoundingClientRect(),
                          c = getComputedStyle(e);
                        return {
                          x: r.x,
                          y: r.y,
                          width: r.width,
                          height: r.height,
                          color: c.color,
                          background: c.backgroundColor,
                          padding: c.padding,
                          fontSize: c.fontSize,
                        };
                      }),
                  ]),
                ),
              selectors,
            );
            pair.push(snapshot);
            snapshots.push({ width, theme, scenario, renderer: i ? 'angular' : 'legacy', snapshot });
            await page.screenshot({
              path: `${folder}/${scenario}-${width}-${theme}-${i ? 'angular' : 'legacy'}.png`,
              fullPage: true,
            });
            if (i)
              assert.ok(
                await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
                `${scenario}/${width} must fit`,
              );
          }
          for (const s of selectors) {
            const [a, b] = pair.map((p) => p[s]);
            if (a.length !== b.length) {
              differences.push(`${scenario}/${width}/${theme} ${s}: count ${a.length} != ${b.length}`);
              continue;
            }
            a.forEach((row, index) => {
              for (const [k, v] of Object.entries(row)) {
                const got = b[index][k];
                if (typeof v === 'number' ? Math.abs(v - got) > 1 : v !== got)
                  differences.push(`${scenario}/${width}/${theme} ${s}[${index}].${k}: ${v} != ${got}`);
              }
            });
          }
        }
    await writeFile(folder + '/snapshots.json', JSON.stringify(snapshots, null, 2));
    await writeFile(folder + '/differences.json', JSON.stringify(differences, null, 2));
    assert.deepEqual(differences.slice(0, 60), [], `All differences: ${folder}/differences.json`);
  },
);
