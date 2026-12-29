import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fixture } from './fixtures/wallpaper-fixture.js';
import { browserPage } from './fixtures/standalone-browser.js';

const browser = { skip: !process.env.WALLTAKER_TEST_BROWSER };
const config = { workflow: true, angularShell: true };
const json = (kind) => ({ accept: 'application/json', 'x-walltaker-view': kind });
const paths = [
  '/browse',
  '/search',
  '/search/index',
  '/search/query?q=cat',
  '/search/results?q=cat',
  '/link_lists',
  '/link_lists/21',
  '/links',
  '/links/new',
  '/links/12/edit',
  '/links/12',
];
async function ready(page, feature) {
  await page.locator('walltaker-app[data-angular-shell=ready]').waitFor();
  await page.locator(`[data-angular-${feature}=ready]`).waitFor();
  assert.deepEqual(
    await page.evaluate(() => ({
      turbo: typeof window.Turbo,
      stimulus: typeof window.Stimulus,
      elements: document.querySelectorAll('turbo-frame,turbo-cable-stream-source,[data-controller],[data-turbo]')
        .length,
    })),
    { turbo: 'undefined', stimulus: 'undefined', elements: 0 },
  );
}

test('discovery, management and wallpaper documents use the standalone shell with independent feature rollback', async (t) => {
  const f = await fixture(t, config);
  for (const path of paths) {
    const response = await f.get(path),
      html = await response.text();
    assert.equal(response.status, 200, path);
    assert.match(html, /<walltaker-app data-state=/, path);
    assert.match(html, /angular-app\.[a-f0-9]{20}\.js/, path);
    assert.match(html, /name="turbo-visit-control" content="reload"/, path);
    assert.doesNotMatch(
      html,
      /<turbo-frame|<turbo-cable-stream-source|data-controller=|data-turbo=|application\.[a-f0-9]+\.js|PRIVATE-/,
      path,
    );
  }
  const legacy = await fixture(t, { workflow: true, angularShell: false });
  for (const path of ['/browse', '/links', '/links/12']) {
    const html = await (await legacy.get(path)).text();
    assert.match(html, /application\.[a-f0-9]+\.js/);
    assert.doesNotMatch(html, /<walltaker-app/);
  }
  for (const [flag, path] of [
    ['angularDiscovery', '/browse'],
    ['angularLinks', '/links'],
    ['angularWallpaper', '/links/12'],
  ]) {
    const rollback = await fixture(t, { ...config, [flag]: false });
    assert.doesNotMatch(await (await rollback.get(path)).text(), /<walltaker-app/);
  }
});

test(
  'standalone discovery and management navigate, deduplicate live cards, preserve forms and cross legacy boundaries',
  browser,
  async (t) => {
    const f = await fixture(t, config),
      b = await browserPage(t, f),
      { page } = b,
      errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(f.base + '/browse');
    await ready(page, 'discovery');
    const model = await (await f.get('/browse', { headers: json('discovery') })).json();
    const stream = model.cards[0].signedStream;
    await b.ready(stream);
    assert.equal(
      b.commands.filter((c) => c.command === 'subscribe' && JSON.parse(c.identifier).signed_stream_name === stream)
        .length,
      1,
      'Repeated new-user and browse cards share one subscription',
    );
    f.state.link.terms = 'Live discovery description';
    await b.push(
      stream,
      '<turbo-stream action="replace" target="link_12"><template><script>window.injected=true</script><p>Untrusted stream HTML</p></template></turbo-stream>',
    );
    await page.locator('#links').getByText('Live discovery description', { exact: true }).waitFor();
    assert.equal(await page.getByText('Untrusted stream HTML').count(), 0);
    assert.equal(await page.evaluate(() => window.injected), undefined);
    await page.getByRole('button', { name: 'By Search', exact: true }).click();
    await page.locator('#q').fill('cat');
    await page.locator('[name=only_online]').check();
    await page.getByRole('button', { name: 'Search Links', exact: true }).click();
    await page.waitForURL('**/search/query?q=cat&only_online=1');
    await page.getByRole('link', { name: 'Next', exact: true }).click();
    await page.waitForURL('**&page=2');
    await page.goBack();
    await page.waitForFunction(
      () => document.querySelector('.linksearch_results__buttons span')?.textContent.trim() === '1',
    );
    assert.equal(await page.locator('#q').inputValue(), 'cat');
    assert.equal(await page.locator('[name=only_online]').isChecked(), true);
    assert.equal(
      b.commands.filter((c) => c.command === 'subscribe' && JSON.parse(c.identifier).signed_stream_name === stream)
        .length,
      2,
      'Refreshing and filtering the same cards retain their subscription',
    );
    await page.getByRole('link', { name: 'Back to browse', exact: true }).click();
    await page.getByRole('button', { name: 'By Kinks', exact: true }).click();
    await page.locator('a[href="/link_lists/21"]').first().click();
    await page.waitForURL('**/link_lists/21');
    await ready(page, 'discovery');

    await page.goto(f.base + '/links');
    await ready(page, 'links');
    await b.ready(stream);
    f.state.link.terms = 'Live management description';
    await b.push(
      stream,
      '<turbo-stream action="replace" target="link_12"><template>Do not render</template></turbo-stream>',
    );
    await page.getByText('Live management description', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'New link', exact: true }).click();
    await page.waitForURL('**/links/new');
    await page.waitForFunction(() => document.querySelector('#link_terms'));
    assert.ok(
      b.commands.some((c) => c.command === 'unsubscribe' && JSON.parse(c.identifier).signed_stream_name === stream),
    );
    await page.locator('#link_terms').fill('New link draft');
    await page.locator('#link_never_expires').check();
    await page.getByRole('button', { name: 'Create Link', exact: true }).click();
    await page.waitForURL('**/links/14');
    await ready(page, 'wallpaper');
    assert.equal(f.state.link.terms, 'New link draft');

    f.state.owner.set_count = 400;
    await page.goto(f.base + '/links/14/edit');
    await ready(page, 'links');
    await page.locator('#link_terms').fill('Edited draft');
    await page.locator('#link_custom_url_checkbox').check();
    await page.locator('#link_custom_url').fill('bad url');
    await page.getByRole('button', { name: 'Update Link', exact: true }).click();
    await page.locator('.link-settings [role=alert]').waitFor();
    assert.equal(await page.locator('#link_terms').inputValue(), 'Edited draft');
    assert.equal(await page.locator('#link_custom_url').inputValue(), 'bad url');
    await page.locator('#link_custom_url').fill('valid-url');
    await page.getByRole('button', { name: 'Update and Test', exact: true }).click();
    await page.getByText(/No posts are selectable with these settings/).waitFor();
    await ready(page, 'links');
    assert.equal(f.state.link.terms, 'Edited draft');
    assert.ok(f.state.calls.some((c) => c.group === 'e621' && c.op === 'search'));
    await page.getByRole('button', { name: 'Update Link', exact: true }).click();
    await page.waitForURL('**/links/14');
    await ready(page, 'wallpaper');

    // A legacy document unloads the Angular app; the reload marker also unloads
    // Turbo when returning from a native page into the standalone workflow.
    await page.goto(f.base + '/login');
    await page.waitForFunction(() => !!window.Turbo);
    await page.evaluate(() => {
      const a = document.createElement('a');
      a.href = '/browse';
      a.textContent = 'Return to browse';
      document.querySelector('main').append(a);
    });
    await page.getByRole('link', { name: 'Return to browse', exact: true }).click();
    await ready(page, 'discovery');
    assert.deepEqual(errors, []);
  },
);

test(
  'standalone wallpaper retains drafts, direct comment updates and presence across reconnects',
  browser,
  async (t) => {
    const f = await fixture(t, config),
      b = await browserPage(t, f),
      { page } = b,
      errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(f.base + '/links/12');
    await ready(page, 'wallpaper');
    const model = await (await f.get('/links/12', { headers: json('wallpaper') })).json();
    for (const s of model.streams) await b.ready(s.signedStream);
    const commands = (action) =>
      b.commands.filter(
        (c) =>
          c.command === 'message' &&
          JSON.parse(c.identifier).channel === 'WebPresenceChannel' &&
          JSON.parse(c.data).action === action,
      );
    assert.equal(commands('view_link').length, 1);
    assert.equal(JSON.parse(commands('view_link')[0].data).link_id, '12');
    await page.getByRole('button', { name: 'Advanced Filters', exact: true }).click();
    await page.locator('#tags').fill('cat');
    await page.getByRole('button', { name: 'Search E621', exact: true }).click();
    await page.locator('[data-post-id="999"]').waitFor();
    await page.locator('#tags').fill('unfinished search');
    f.state.latest.created_at = new Date().toISOString();
    const details = model.streams.find((s) => s.target === 'link_details_12');
    await b.push(
      details.signedStream,
      '<turbo-stream action="replace" target="link_details_12"><template>Wrong details HTML</template></turbo-stream>',
    );
    await page.getByText('Wallpaper was just changed').waitFor();
    assert.equal(await page.locator('#tags').inputValue(), 'unfinished search');
    assert.equal(await page.getByText('Wrong details HTML').count(), 0);
    await page.locator('[data-post-id="999"]').click();
    await page.getByRole('button', { name: 'Set Wallpaper', exact: true }).click();
    await page.locator('dialog[open]').waitFor();
    await page.getByRole('button', { name: 'Yes, Use This Wallpaper', exact: true }).click();
    await page.locator('[data-post-id="999"] .e621-sent-badge').waitFor();
    assert.equal(f.state.calls.filter((c) => c.group === 'wallpaper' && c.op === 'update').length, 1);
    await page.getByRole('button', { name: 'Toggle comments', exact: true }).click();
    await page.locator('#comment_content').fill('Pending comment');
    let release;
    f.state.holdComment = new Promise((resolve) => {
      release = resolve;
    });
    t.after(() => release());
    await page.locator('.new_comment_form input[type=submit]').click();
    await page.waitForFunction(() => document.querySelector('.new_comment_form input[type=submit]').disabled);
    const comments = model.streams.find((s) => s.target === 'link_comments_12');
    f.state.comments.push({ id: 1, user_id: 8, content: 'Concurrent live comment' });
    await b.push(
      comments.signedStream,
      '<turbo-stream action="prepend" target="link_comments"><template>Wrong comment HTML</template></turbo-stream>',
    );
    release();
    await page.getByText('Concurrent live comment', { exact: true }).waitFor();
    await page.getByText('Pending comment', { exact: true }).waitFor();
    assert.equal(await page.locator('#comment_content').inputValue(), '');
    assert.equal(await page.getByText('Wrong comment HTML').count(), 0);
    await page.locator('#comment_content').fill('Unsent draft');
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
    f.state.link.terms = 'Caught up after reconnect';
    f.state.comments.push({ id: 3, user_id: 8, content: 'Missed comment' });
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await page.getByText('Caught up after reconnect', { exact: true }).waitFor();
    await page.getByText('Missed comment', { exact: true }).waitFor();
    for (const s of model.streams) await b.ready(s.signedStream);
    assert.equal(commands('view_link').length, 2, 'Reconnect restores exactly one presence view');
    assert.equal(await page.locator('#comment_content').inputValue(), 'Unsent draft');
    assert.equal(await page.locator('#tags').inputValue(), 'unfinished search');
    assert.equal(
      await page.getByRole('button', { name: 'Advanced Filters', exact: true }).getAttribute('aria-expanded'),
      'true',
    );
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /Need help getting set up/ }).click();
    await page.getByRole('button', { name: /Install iOS Widget/ }).click();
    await page.locator('dialog[open]').getByRole('heading', { name: 'iOS Widget Installation' }).waitFor();
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    assert.deepEqual(errors, []);
  },
);

test(
  'standalone workflow matches the existing Angular layouts in both themes at desktop and mobile sizes',
  browser,
  async (t) => {
    const fs = [await fixture(t, { workflow: true, angularShell: false }), await fixture(t, config)];
    const bs = [await browserPage(t, fs[0]), await browserPage(t, fs[1])];
    const folder = '/tmp/walltaker-discovery-shell-parity';
    await mkdir(folder, { recursive: true });
    const selectors = [
      'main',
      '.task-tools',
      '.task-tools button',
      'main h2',
      '.browse-links__subheading',
      '.link',
      '.link--terms',
      '.link-search',
      '.link-search input',
      '.form__row',
      '.accent-block',
      '.link-settings',
      '.link-settings input',
      '.link-settings textarea',
      '.link--form__section',
      '.abilities__ability',
      '.client-configs__wrapper',
      '.client-configs',
      '.client-configs > a',
      '.background-sample',
      '.tabs',
      '.tabs__labels',
      '.porn-search-form',
      '#tags',
      '.porn-search-form button',
      '.e621-advanced-filters',
      '.kinks',
      '.kink',
      'footer',
    ];
    const differences = [],
      snapshots = [];
    for (const width of [1440, 390])
      for (const theme of ['light', 'dark'])
        for (const scenario of [
          '/browse',
          '/search/query?q=cat',
          '/link_lists',
          '/link_lists/21',
          '/links',
          '/links/new',
          '/links/12/edit',
          '/links/12',
          'setup',
          'visitor',
          'anonymous',
          'restricted',
        ]) {
          const pair = [];
          for (let i = 0; i < 2; i++) {
            const f = fs[i],
              { page } = bs[i];
            f.state.viewer =
              scenario === 'anonymous' ? null : scenario === 'visitor' ? { id: 8, username: 'Bob' } : f.state.owner;
            f.state.abilities = scenario === 'restricted' ? [{ id: 1, link_id: 12, ability: 'is_master_only' }] : [];
            f.state.leash = scenario === 'restricted' ? { pet_id: 7, master_id: 9 } : null;
            await page.setViewportSize({ width, height: 1000 });
            const path = scenario.startsWith('/') ? scenario : '/links/12';
            await page.goto(f.base + path, { waitUntil: 'domcontentloaded' });
            await page.locator('html[data-node-frontend=ready]').waitFor();
            const feature = path.startsWith('/links')
              ? /\/(?:new|edit)$/.test(path) || path === '/links'
                ? 'links'
                : 'wallpaper'
              : 'discovery';
            await page.locator(`[data-angular-${feature}=ready]`).waitFor();
            if (i) await ready(page, feature);
            if (scenario === 'setup') await page.getByRole('button', { name: /Need help getting set up/ }).click();
            await page.evaluate(async (theme) => {
              document.documentElement.classList.remove('force-light', 'force-dark');
              document.documentElement.classList.add('force-' + theme);
              document.activeElement?.blur();
              await document.fonts.ready;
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
            snapshots.push({ width, theme, scenario, renderer: i ? 'standalone' : 'island', snapshot });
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
          if (differences.length)
            for (let i = 0; i < 2; i++)
              await bs[i].page.screenshot({
                path: `${folder}/${scenario.replaceAll('/', '_')}-${width}-${theme}-${i}.png`,
                fullPage: true,
              });
        }
    await writeFile(folder + '/snapshots.json', JSON.stringify(snapshots, null, 2));
    await writeFile(folder + '/differences.json', JSON.stringify(differences, null, 2));
    assert.deepEqual(differences.slice(0, 60), [], `All differences: ${folder}/differences.json`);
  },
);
