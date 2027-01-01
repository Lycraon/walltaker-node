import { test } from 'node:test';
import assert from 'node:assert/strict';
import copy from './fixtures/original-copy.json' with { type: 'json' };
import { parseDocument } from 'htmlparser2';
import {
  form,
  setup,
  show,
  list,
  browse,
  searchResults,
  selector,
  e621,
  e621Results,
  kinkTools,
  card,
  details,
} from '../src/templates/wallpaper.js';
import { html } from '../src/templates/html.js';
import { profilePages } from '../src/templates/profiles.js';

const user = { id: 7, username: 'CopyReview', set_count: 400, mascot: 'ki', pervert: false };
const link = { id: 12, user_id: 7, never_expires: true, min_score: 0, blacklist: '', terms: '', expires: null };
const view = (changes = {}) => ({
  user,
  users: new Map([['7', user]]),
  link,
  links: [link],
  graph: {
    users: [user],
    memberships: [{ id: 1, user_id: '7', kink_id: '21', is_starred: true }],
    kinks: [{ id: 21, name: 'test_kink', works_on_e621: true }],
    abilities: [],
    past_links: [],
  },
  flash: {},
  baseUrl: 'http://localhost',
  csrf: 'test',
  asset: (name) => '/node-assets/' + name,
  media: (url) => url,
  stream: () => html``,
  globalStream: () => '',
  posts: [],
  tags: '',
  ...changes,
});
const text = (value) =>
  String(value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
function elements(root, predicate) {
  const found = [];
  function walk(node) {
    if (node.type === 'tag' && predicate(node)) found.push(node);
    for (const child of node.children || []) walk(child);
  }
  walk(root);
  return found;
}
const byId = (root, id) => elements(root, (node) => node.attribs.id === id)[0];

test('link cards retain headings, inline formatting and line breaks across browse, search and detail pages', () => {
  const formatted = {
    ...link,
    terms:
      '<p></p><h2 style="color:#ffffff;text-align:center;">Phone Widget!</h2><p></p>\n<br>Taller images work best, but feel free to send anything!',
  };
  const v = view({
    link: formatted,
    links: [formatted],
    new_user_links: [formatted],
    total: 1,
    page: 1,
    has_next: false,
  });
  for (const render of [browse, searchResults, show]) {
    const output = String(render(v)),
      dom = parseDocument(output),
      terms = elements(dom, (node) => node.attribs.class === 'link--terms');
    assert.ok(terms.length);
    assert.ok(text(output).includes('Taller images work best, but feel free to send anything!'));
    for (const item of terms) {
      const heading = elements(item, (node) => node.name === 'h2')[0];
      assert.ok(heading);
      assert.equal(heading.attribs.style, 'color:#ffffff;text-align:center');
      assert.equal(heading.children[0].data, 'Phone Widget!');
      assert.ok(elements(item, (node) => node.name === 'br').length);
    }
  }
});

test('link terms keep plain text paragraphs while rejecting executable markup and styles', () => {
  let output = String(card(view(), { ...link, terms: 'First line\r\nSecond line\r\n\r\nNew paragraph' }));
  assert.match(output, /<p>First line<br \/>Second line<\/p><p>New paragraph<\/p>/);
  output = String(
    card(view(), {
      ...link,
      terms:
        '<script>attack()</script><style>body{display:none}</style><iframe src="https://example.test"></iframe><h2 onclick="attack()" style="color:red;text-align:center;position:fixed;behavior:url(evil);background-image:url(javascript:attack());font-size:expression(attack())">Heading</h2><a href="javascript:attack()" onmouseover="attack()">Unsafe</a><a href="https://example.test" target="_blank">Safe</a>',
    }),
  );
  assert.match(output, /<h2 style="color:red;text-align:center">Heading<\/h2>/);
  assert.doesNotMatch(
    output,
    /attack\(|<script|<style|<iframe|onclick|onmouseover|position:|behavior:|background-image:/,
  );
  assert.match(output, /<a href="https:\/\/example.test" target="_blank" rel="noopener noreferrer">Safe<\/a>/);
  const formatting = '<b>Bold</b> <strong>Strong</strong> <i>Italic</i> <em>Emphasis</em> <u>Underline</u> <s>Strike</s><ul><li>List item</li></ul><span style="color:red;text-decoration:underline">Styled text</span>';
  const formatted = parseDocument(String(card(view(), { ...link, terms: formatting })));
  const description = elements(formatted, node => node.attribs.class === 'link--terms')[0];
  for (const tag of ['b', 'strong', 'i', 'em', 'u', 's', 'ul', 'li'])
    assert.ok(elements(description, node => node.name === tag).length, `${tag} formatting is preserved`);
  assert.equal(elements(description, node => node.name === 'span')[0].attribs.style, 'color:red;text-decoration:underline');
});

test('browse, search and detail cards agree on WebSocket presence and the configured client label', () => {
  const live = {
    ...link,
    last_ping: null,
    last_ping_user_agent: 'WalltakerDesktop/1.0',
    live_client_started_at: new Date().toISOString(),
  };
  const v = view({ link: live, links: [live], new_user_links: [live], total: 1, page: 1, has_next: false });
  v.graph.connected = ['12'];
  v.graph.clients = [
    {
      id: 1,
      match_text: 'WalltakerDesktop',
      link_name: 'Desktop client',
      icon_name: 'desktop-outline',
      device_type: 'desktop',
    },
  ];
  for (const render of [browse, searchResults, show]) {
    const dom = parseDocument(String(render(v))),
      cards = elements(dom, (node) => node.attribs.class === 'link');
    assert.ok(cards.length);
    for (const item of cards) {
      const presence = elements(item, (node) => node.attribs.class === 'link--presence')[0];
      assert.equal(elements(presence, (node) => node.name === 'strong')[0].attribs.class, 'online');
      assert.ok(elements(presence, (node) => node.name === 'ion-icon' && node.attribs.name === 'pulse-sharp').length);
      const device = elements(item, (node) => node.attribs.class === 'link--device-in-use')[0];
      assert.equal(elements(device, (node) => node.name === 'span')[0].children[0].data, 'Desktop client');
      assert.equal(elements(device, (node) => node.name === 'ion-icon')[0].attribs.name, 'desktop-outline');
    }
  }
  v.graph.connected = [];
  assert.match(String(card(v, live)), /class="offline"/);
  assert.match(String(card(v, { ...live, last_ping: new Date().toISOString() })), /class="online"/);
  assert.match(
    String(
      card(v, {
        ...live,
        last_ping: new Date(Date.now() - 10 * 60000).toISOString(),
        last_ping_user_agent: 'widgetExtension',
      }),
    ),
    /class="online"/,
  );
  assert.match(
    String(card(v, { ...live, last_ping: new Date(Date.now() - 2 * 60000).toISOString() })),
    /class="offline"/,
  );
});

test('native new/edit forms retain the original paragraphs and CSS-targeted controls', async () => {
  for (const creating of [true, false]) {
    const output = String(form(view({ creating }))),
      dom = parseDocument(output);
    for (const paragraph of creating ? copy.linkFormNew : copy.linkFormEdit)
      assert.ok(text(output).includes(paragraph), paragraph);
    const label = elements(dom, (node) => node.name === 'label' && node.attribs.for === 'link_blacklist')[0];
    assert.match(label.attribs.style, /display:\s*block/);
    assert.equal(byId(dom, 'link_blacklist').attribs.type, 'text');
    assert.equal(byId(dom, 'link_terms').attribs.rows, '5');
    assert.equal(byId(dom, 'link_terms').attribs.maxlength, '4000');
    assert.equal(byId(dom, 'link_custom_url').attribs.type, 'text');
    assert.equal(byId(dom, 'link_theme').attribs.type, 'text');
    const row = elements(dom, (node) => node.attribs.class === 'link--form--submit-row')[0];
    const submits = row.children.filter((node) => node.type === 'tag');
    assert.deepEqual(
      submits.map((n) => [n.name, n.attribs.type, n.attribs.value]),
      [
        ['input', 'submit', creating ? 'Create Link' : 'Update Link'],
        ['input', 'submit', 'Update and Test'],
      ],
    );
    assert.equal(submits[1].attribs.class, 'secondary');
    assert.ok(text(output).includes('Requires the silver trophy (set >300 wallpapers for others)'));
  }
});
test('all mascot toggle names and original descriptions survive enabled and disabled states', async () => {
  for (const mascot of ['ki', 'warren', 'taylor'])
    for (const pervert of [false, true])
      for (const enabled of [false, true]) {
        const selected = { ...user, mascot, pervert },
          name = mascot[0].toUpperCase() + mascot.slice(1),
          v = view({ user: selected });
        v.graph.abilities = enabled ? [{ link_id: 12, ability: 'can_be_set_by_lizard' }] : [];
        const output = text(form(v));
        assert.ok(output.includes(`${pervert ? 'Perverted ' : ''}${name} is ${enabled ? 'welcomed' : 'turned away'}`));
        assert.ok(output.includes((enabled ? 'Disallow ' : 'Allow ') + name));
        if (enabled)
          assert.ok(output.includes(copy.lizardDescriptions[mascot + ':' + pervert]), mascot + ' ' + pervert);
      }
});
test('setup preserves original instructions, download/widget presentation and starts collapsed', async () => {
  const output = String(setup(view(), link)),
    dom = parseDocument(output);
  assert.match(output, /data-accordion-expand-value="false"/);
  assert.match(output, /data-accordion-target="content" style="display: none"/);
  for (const paragraph of copy.linkSetup) assert.ok(text(output).includes(paragraph), paragraph);
  assert.ok(text(output).includes('either enter your Feed ID: "12" or import one of the following files:'));
  const configs = elements(dom, (node) => node.attribs.class === 'client-configs')[0];
  assert.ok(configs);
  const widget = elements(configs, (node) => node.attribs['data-controller'] === 'widget-installer')[0];
  assert.equal(widget.attribs.class, 'as-link no-underline');
  assert.ok(elements(configs, (node) => node.name === 'a' && 'download' in node.attribs).length);
  assert.ok(text(output).includes('Install iOS Widget beta'));
});
test('WebSocket API key ability shows both toggle states without exposing a key', () => {
  for (const enabled of [false, true]) {
    const v = view();
    v.user = { ...user, api_key: 'PRIVATE-KEY-SENTINEL' };
    v.graph.abilities = enabled ? [{ link_id: 12, ability: 'requires_api_key' }] : [];
    const output = String(form(v)),
      dom = parseDocument(output),
      frame = byId(dom, 'link_form_abilities');
    const toggle = elements(
      frame,
      (node) => node.name === 'form' && node.attribs.action === '/links/12/abilities/requires_api_key',
    )[0];
    assert.ok(toggle);
    assert.equal(toggle.attribs.method, 'post');
    assert.equal(
      elements(toggle, (node) => node.name === 'input' && node.attribs.name === 'authenticity_token')[0].attribs.value,
      'test',
    );
    assert.ok(text(output).includes(enabled ? 'Make API key optional' : 'Require API key'));
    assert.ok(text(output).includes('API key ' + (enabled ? 'required' : 'optional')));
    assert.doesNotMatch(output, /PRIVATE-KEY-SENTINEL/);
  }
});
test('list/detail toolbars keep un-underlined links and visible heading icon spacing', () => {
  const output = String(list(view())),
    dom = parseDocument(output);
  assert.match(output, /<ion-icon[^>]+name="document"[^>]*><\/ion-icon> Your Links/);
  assert.equal(
    elements(dom, (node) => node.name === 'a' && node.attribs.href === '/links/wizard')[0].attribs.class,
    'no-underline',
  );
  const detailDom = parseDocument(String(show(view())));
  assert.equal(
    elements(detailDom, (node) => node.name === 'a' && node.attribs.href === '/links/12/edit')[0].attribs.class,
    'no-underline',
  );
});
test('wallpaper details keep thumbnail and original image sources separate, with posters for videos', () => {
  for (const extension of ['jpg', 'png', 'webp', 'gif', 'mp4', 'webm']) {
    const wallpaper = {
      ...link,
      post_url: `https://example.test/original.${extension}`,
      post_thumbnail_url: 'https://example.test/thumbnail.jpg',
    };
    const dom = parseDocument(String(details(view(), wallpaper)));
    const figure = elements(dom, (node) => node.name === 'figure')[0],
      image = elements(figure, (node) => node.name === 'img')[0];
    assert.equal(image.attribs.src, wallpaper.post_thumbnail_url);
    assert.equal(figure.attribs['data-embiggen-toggle-thumbnail-value'], wallpaper.post_thumbnail_url);
    assert.equal(
      figure.attribs['data-embiggen-toggle-original-value'],
      ['mp4', 'webm'].includes(extension) ? wallpaper.post_thumbnail_url : wallpaper.post_url,
    );
  }
});
test('e621 uses original search field selectors, nested styled kink chips, stars and empty initial results', async () => {
  const v = view(),
    output = String(e621(v)),
    dom = parseDocument(output);
  assert.equal(byId(dom, 'tags').attribs.type, 'text');
  assert.equal(byId(dom, 'tags').attribs.name, 'tags');
  const searchForm = elements(byId(dom, 'pornsearch_input'), (node) => node.name === 'form')[0];
  assert.ok('data-turbo-stream' in searchForm.attribs);
  assert.equal(elements(searchForm, (node) => node.attribs.name === 'full_rerender')[0].attribs.value, '1');
  const advanced = elements(searchForm, (node) => node.attribs['data-porn-search-target'] === 'advancedFilters')[0];
  assert.equal(advanced.attribs['data-accordion-expand-value'], 'false');
  const toggle = elements(advanced, (node) => node.name === 'button' && node.attribs['data-accordion-target'] === 'trigger')[0];
  assert.equal(toggle.attribs.type, 'button');
  assert.equal(toggle.attribs['aria-expanded'], 'false');
  assert.equal(toggle.attribs['aria-label'], 'Advanced Filters');
  assert.equal(byId(dom, toggle.attribs['aria-controls']).attribs.style, 'display: none');
  const submit = elements(searchForm, (node) => node.name === 'button' && node.attribs.type === 'submit')[0];
  assert.equal(submit.attribs['aria-label'], 'Search E621');
  assert.ok(elements(submit, (node) => node.name === 'ion-icon' && node.attribs.name === 'search-outline').length);
  assert.ok(text(output).includes("Some of CopyReview's kinks:"));
  const kink = byId(dom, 'kink_21');
  assert.equal(kink.attribs.class, 'kink valid');
  assert.ok(elements(kink, (node) => node.name === 'ion-icon' && node.attribs.name === 'star').length);
  const anchor = elements(kink, (node) => node.name === 'a')[0];
  assert.equal(new URL(anchor.attribs.href, 'http://localhost').searchParams.get('tags'), 'test_kink');
  assert.equal(anchor.attribs['data-action'], 'click->porn-search#add_kink keydown.space->porn-search#add_kink');
  assert.equal(anchor.attribs['data-kink'], 'test_kink');
  assert.equal(anchor.attribs['data-porn-search-target'], 'kink');
  assert.equal(anchor.attribs.role, 'button');
  assert.equal(anchor.attribs['aria-pressed'], 'false');
  assert.equal(anchor.attribs.target, '_self');
  assert.ok(!('data-turbo-stream' in anchor.attribs));
  assert.equal(
    text(
      byId(dom, 'pornsearch_results')
        .children.map((n) => n.data || '')
        .join(''),
    ),
    '',
  );
  assert.doesNotMatch(output, /that search returned nothing/);
  const noKinks = view();
  noKinks.graph.memberships = [];
  assert.doesNotMatch(String(e621(noKinks)), /kinks:/);
  assert.ok(String(kinkTools(v)).includes('id="kink_list"'));
  v.graph.abilities = [{ link_id: 12, ability: 'can_show_videos' }];
  const configured = { ...link, blacklist: Array.from({ length: 37 }, (_, i) => 'tag_' + i).join(' ') };
  for (const paragraph of copy.pornSelector.filter((p) => !p.startsWith('Some searches may fail!')))
    assert.ok(text(selector(v, configured)).includes(paragraph), paragraph);
  assert.doesNotMatch(String(selector(v, configured)), /Link has long blacklist|Some searches may fail/);
  assert.doesNotMatch(String(show(view({ link: configured }))), /Configuration warning|only.*tags a user can search/);
});
test('enabled profile kinks retain the edit/star/remove controls and card chip layout', () => {
  const v = view();
  v.graph.abilities = [{ link_id: 12, ability: 'is_kink_aligned' }];
  const output = String(form(v)),
    dom = parseDocument(output);
  assert.ok(byId(dom, 'kink_form'));
  assert.ok(elements(dom, (n) => n.name === 'form' && n.attribs.action === '/kinks/21/star').length);
  assert.ok(elements(dom, (n) => n.name === 'form' && n.attribs.action === '/kinks/21').length);
  assert.match(String(card(v, link)), /class="kink valid"/);
});
test('profile and link kink hearts match the viewer’s list and follow any owner star', () => {
  const other = { id: 8, username: 'OtherUser' },
    otherLink = { ...link, user_id: 8 };
  const v = view({ link: otherLink, targetUser: other, isCurrent: false });
  v.users.set('8', other);
  v.graph.abilities = [{ link_id: 12, ability: 'is_kink_aligned' }];
  v.graph.kinks = [21, 22, 23, 24].map((id) => ({ id, name: 'kink_' + id, works_on_e621: true }));
  v.graph.memberships = [
    { id: 1, user_id: '7', kink_id: '21', is_starred: false },
    { id: 2, user_id: 7, kink_id: 22, is_starred: true },
    { id: 3, user_id: 8, kink_id: 21, is_starred: true },
    { id: 4, user_id: 8, kink_id: 22, is_starred: false },
    { id: 5, user_id: 8, kink_id: 23, is_starred: true },
    { id: 6, user_id: 8, kink_id: 24, is_starred: false },
  ];
  const renderers = [
    (values) => profilePages['profile-interests'](values),
    (values) => card(values, values.link),
    kinkTools,
  ];
  const names = (dom, id) =>
    elements(byId(dom, id), (node) => node.name === 'ion-icon').map((node) => node.attribs.name);
  for (const render of renderers) {
    const dom = parseDocument(String(render(v)));
    assert.deepEqual(names(dom, 'kink_21'), ['star', 'heart']);
    assert.deepEqual(names(dom, 'kink_22'), ['heart']);
    assert.deepEqual(names(dom, 'kink_23'), ['star']);
    assert.deepEqual(names(dom, 'kink_24'), []);
    assert.equal(elements(dom, (node) => node.attribs['aria-label'] === 'In your kink list').length, 2);
    const anonymous = parseDocument(String(render({ ...v, user: null })));
    assert.equal(elements(anonymous, (node) => node.name === 'ion-icon' && node.attribs.name === 'heart').length, 0);
    assert.deepEqual(names(anonymous, 'kink_21'), ['star']);
    const changedList = {
      ...v,
      graph: { ...v.graph, memberships: v.graph.memberships.filter((m) => String(m.user_id) !== '7') },
    };
    assert.doesNotMatch(String(render(changedList)), /name="heart"/);
    const ownView = { ...v, link: { ...link, user_id: '7' }, targetUser: user };
    const ownKinks = parseDocument(String(render(ownView)));
    assert.equal(elements(ownKinks, (node) => node.name === 'ion-icon' && node.attribs.name === 'heart').length, 0);
    assert.deepEqual(names(ownKinks, 'kink_22'), ['star']);
  }
  const ownProfile = profilePages['profile-interests']({ ...v, targetUser: user, isCurrent: true });
  assert.doesNotMatch(String(ownProfile), /name="heart"/);
  assert.match(String(ownProfile), /action="\/kinks\/21\/star"/);
});
test('e621 omits unavailable media cards while retaining navigation and empty results', () => {
  const available = { id: 1, file: { url: 'https://example.com/1.jpg' }, preview: { url: 'https://example.com/1.webp' } };
  const hidden = { id: 2, file: { url: null }, preview: { url: null } };
  const noPreview = { ...available, id: 3, preview: { url: null } };
  const noOriginal = { ...available, id: 4, file: { url: null } };
  for (const target of [link, null]) {
    const v = view({ link: target, thread_id: 9, pageNumber: 1, totalPages: 2,
      posts: [hidden, available, noPreview, noOriginal] });
    const dom = parseDocument(String(e621Results(v)));
    assert.deepEqual(elements(dom, (node) => node.name === 'img').map((node) => node.attribs.alt), ['Select post 1']);
    assert.equal(elements(dom, (node) => node.name === 'form').length, 1);
    assert.doesNotMatch(text(e621Results(v)), /Preview unavailable|Blacklisted/);

    const emptyResult = String(e621Results({ ...v, posts: [hidden, noPreview, noOriginal] }));
    assert.match(emptyResult, /that search (?:returned nothing|did not return any results)/);
    assert.doesNotMatch(emptyResult, /<form|<img|Preview unavailable|Blacklisted/);
    assert.match(emptyResult, /page_number=2/);
    // Message searches must advance past the upstream results even when hidden.
    if (!target) assert.match(emptyResult, /after=4/);
  }
  const filtered = String(e621Results(view({ posts: [hidden], pageNumber: 1,
    pagination: { nextCursor: 'next', previousCursor: null, scanLimited: true } })));
  assert.match(filtered, /No allowed posts were found in this batch/);
  assert.match(filtered, /search_cursor=next/);
  assert.doesNotMatch(filtered, /<form|<img|Preview unavailable|Blacklisted/);
});

test('e621 empty search results preserve the original theme/no-theme/thread wording', () => {
  for (const [target, expected] of [
    [
      link,
      'that search returned nothing. This search obeys the e621 global blacklist, and also has some light filtering to prevent easy abuse.',
    ],
    [
      { ...link, theme: 'test_kink' },
      'that search may not have returned any results that match the theme tag (test_kink) that the link owner chose. Search with an empty tag list to see all theme-matching posts.',
    ],
    [null, 'that search did not return any results.'],
  ])
    assert.ok(text(e621Results(view({ link: target }))).includes(expected));
});
