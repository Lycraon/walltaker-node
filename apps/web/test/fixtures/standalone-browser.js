export async function browserPage(t, f, { age = true } = {}) {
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
  const commands = [];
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
      commands.push(message);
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
    commands,
    sockets,
    ready,
    push: async (signed, html) => {
      await ready(signed);
      const found = find(signed);
      found.entry.socket.send(JSON.stringify({ identifier: found.id, message: html }));
    },
  };
}
