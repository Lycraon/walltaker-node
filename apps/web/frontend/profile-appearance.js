import valueParser from 'postcss-value-parser';

const colourNames = [
  '--bg',
  '--accent-bg',
  '--text',
  '--text-light',
  '--accent',
  '--border',
  '--border-color',
  '--link-color',
];
const ignoredText = /[\u0000-\u001f\u007f\u202a-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/u;
const cssUnescape = (value) =>
  value.replace(/\\([\da-f]{1,6})\s?|\\(.)/gi, (_, hex, char) => {
    const point = hex ? parseInt(hex, 16) : 0;
    return hex
      ? point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
        ? String.fromCodePoint(point)
        : '\ufffd'
      : char;
  });
export function contentText(value) {
  if (!value || ['none', 'normal'].includes(value)) return null;
  const nodes = valueParser(value).nodes.filter((node) => node.type !== 'space' && node.type !== 'comment');
  if (!nodes.length || nodes.some((node) => node.type !== 'string')) return null;
  const text = nodes
    .map((node) => cssUnescape(node.value))
    .join('')
    .trim();
  return text && Array.from(text).length <= 100 && !ignoredText.test(text) && /[^\s\p{Cf}]/u.test(text)
    ? text
    : null;
}
export function contentURL(value, baseUrl) {
  if (!value) return null;
  const nodes = valueParser(value).nodes.filter((node) => node.type !== 'space' && node.type !== 'comment');
  if (nodes.length !== 1 || nodes[0].type !== 'function' || nodes[0].value.toLowerCase() !== 'url')
    return null;
  const parts = nodes[0].nodes.filter((node) => node.type !== 'space' && node.type !== 'comment');
  if (parts.length !== 1 || !['string', 'word'].includes(parts[0].type)) return null;
  const raw = cssUnescape(parts[0].value);
  if (raw.length > 16384 || ignoredText.test(raw)) return null;
  try {
    const url = new URL(raw, baseUrl),
      base = new URL(baseUrl);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
    // Same-host resources must be immutable assets or signed proxy media.
    if (
      url.hostname === base.hostname &&
      !(
        url.origin === base.origin &&
        (url.pathname.startsWith('/node-assets/') || url.pathname === '/e621-media')
      )
    )
      return null;
    if (
      url.hostname !== base.hostname &&
      (url.protocol !== 'https:' ||
        /^(?:localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|\[)/i.test(url.hostname))
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}
const colour = (value, minimumAlpha = 0) => {
  const match = /^rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/.exec(
    value || '',
  );
  if (!match) return null;
  const alpha = Number(match[4] ?? 1);
  if (!Number.isFinite(alpha) || alpha < minimumAlpha || alpha > 1) return null;
  const channels = match.slice(1, 4).map(Number);
  return channels.every((channel) => channel >= 0 && channel <= 255) ? value : null;
};
const font = (value) => (value && value.length < 512 && !/[\u0000-\u001f<>;{}]/u.test(value) ? value : null);
const escapeAttribute = (value) =>
  value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
  );

// These selectors belong to the application. No authored selector, URL or
// action is accepted by the appearance bridge.
const navigation = {
  account: '.user-tools > a.username',
  browse: '.user-tools__browse > a[href="/browse"]',
  links: '.user-tools > a[href="/links"]',
  friends: '.user-tools > a[href="/friendships"]',
  logout: '.user-tools > a[href="/logout"]',
  signup: '.user-tools > a[href="/signup"]',
  login: '.user-tools > a[href="/login"]',
  messages: '.user-tools__nested > a[href="/messages"]',
  return: '.user-tools__browse .return-from-surrender',
};

export function replacementText(parts, original) {
  if (!parts) return null;
  const text = parts.replacement || [parts.prefix, parts.includeOriginal ? original.trim() : '', parts.suffix]
    .filter(Boolean).join(' ');
  return text && Array.from(text).length <= 100 && !ignoredText.test(text) ? text : null;
}

// A decorative frame cannot execute scripts, navigate, receive clicks, or make
// credentialed requests to application actions, including through redirects.
export function decorativeDocument(url, baseUrl, fit = 'contain') {
  const media = new URL(url),
    base = new URL(baseUrl);
  const imageSource =
    media.origin === base.origin ? `${base.origin}/node-assets/ ${base.origin}/e621-media` : media.origin;
  const csp = `default-src 'none'; script-src 'none'; script-src-attr 'none'; style-src 'unsafe-inline'; img-src ${imageSource}; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'`;
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${escapeAttribute(csp)}"><meta name="referrer" content="no-referrer"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}img{display:block;width:100%;height:100%;object-fit:${fit === 'cover' ? 'cover' : 'contain'}}</style><img alt="" referrerpolicy="no-referrer" src="${escapeAttribute(url)}">`;
}

export function readAppearance(doc, baseUrl) {
  const win = doc.defaultView,
    probe = doc.querySelector('body > header[data-profile-theme-probe]');
  if (!win || !probe) return null;
  const computed = (node, pseudo) => win.getComputedStyle(node, pseudo);
  const colours = {},
    swatch = doc.createElement('span');
  swatch.style.setProperty('transition', 'none', 'important');
  swatch.style.setProperty('animation', 'none', 'important');
  probe.append(swatch);
  for (const name of colourNames) {
    if (!computed(probe).getPropertyValue(name).trim()) continue;
    swatch.style.setProperty('color', `var(${name})`, 'important');
    const value = computed(swatch).color;
    if (colour(value)) colours[name] = value;
  }
  swatch.remove();
  const heading = probe.querySelector('h1'),
    title = probe.querySelector('#title'),
    desktop = title?.querySelector('.show-desktop'),
    mobile = title?.querySelector('.show-mobile');
  const candidates = [desktop, title, heading?.querySelector('a'), heading].filter(Boolean);
  const generated = (node) => {
    const style = computed(node),
      before = computed(node, '::before'),
      after = computed(node, '::after');
    const prefix = contentText(before.content),
      suffix = contentText(after.content),
      replacement = contentText(style.content);
    if (replacement) return { text: replacement, style, parts: { replacement } };
    if (!prefix && !suffix) return null;
    const hidden =
      parseFloat(style.fontSize) === 0 ||
      style.visibility === 'hidden' ||
      style.display === 'none' ||
      Number(style.opacity) === 0 ||
      /rgba\([^)]*,\s*0\)/.test(style.color);
    const own = hidden
      ? ''
      : [...node.childNodes]
          .filter((child) => child.nodeType === 3)
          .map((child) => child.nodeValue)
          .join('')
          .trim();
    const text = [prefix, own, suffix].filter(Boolean).join(' ');
    return Array.from(text).length <= 100
      ? { text, style: prefix ? before : after, parts: { prefix, suffix, includeOriginal: !hidden } }
      : null;
  };
  let text = null,
    mascot = null,
    textStyle = null;
  for (const node of candidates) {
    const value = generated(node);
    if (!text && value) {
      text = value.text;
      textStyle = value.style;
    }
    for (const pseudo of ['::before', '::after'])
      mascot ||= contentURL(computed(node, pseudo).content, baseUrl);
  }
  for (const node of probe.querySelectorAll('.mascot')) {
    const style = computed(node);
    mascot = contentURL(style.content, baseUrl) || contentURL(style.backgroundImage, baseUrl) || mascot;
  }
  const body = computed(doc.body),
    header = computed(probe),
    headingStyle = textStyle || computed(desktop || heading);
  const cosmetic = (node, generatedValue = node && generated(node)) => {
    if (!node) return null;
    const style = generatedValue?.style || computed(node);
    return {
      parts: generatedValue?.parts || null,
      font: font(style.fontFamily),
      color: colour(style.color),
      background: colour(computed(node).backgroundColor),
    };
  };
  const warning = probe.querySelector('.header__age-warning');
  const warningAppearance = cosmetic(warning);
  if (warningAppearance) {
    const size = parseFloat((generated(warning)?.style || computed(warning)).fontSize);
    warningAppearance.fontSize = Number.isFinite(size) && size > 0 ? Math.min(28, Math.max(10, size)) : null;
  }
  const mobileStyle = mobile && (generated(mobile)?.style || computed(mobile));
  return {
    colours,
    text,
    mobileText: mobile ? generated(mobile)?.text || null : null,
    mascot,
    background: contentURL(body.backgroundImage, baseUrl),
    headerBackground: colour(header.backgroundColor),
    font: font(headingStyle.fontFamily),
    titleColor: colour(headingStyle.color),
    mobileFont: mobileStyle && font(mobileStyle.fontFamily),
    mobileColor: mobileStyle && colour(mobileStyle.color),
    bannerBackground: colour(computed(heading.querySelector('a')).backgroundColor),
    warning: warningAppearance,
    navigation: Object.fromEntries(Object.entries(navigation).map(([key, selector]) => [key, cosmetic(probe.querySelector(selector))])),
  };
}

export function applyAppearance(doc, appearance, baseUrl) {
  const header = doc.querySelector('body > header');
  if (!header || !appearance) return () => {};
  const restore = [],
    temporary = [];
  const set = (node, property, value) => {
    if (!node || value == null) return;
    const previous = node.style.getPropertyValue(property),
      priority = node.style.getPropertyPriority(property);
    node.style.setProperty(property, value);
    restore.push(() =>
      previous ? node.style.setProperty(property, previous, priority) : node.style.removeProperty(property),
    );
  };
  // Only bounded cosmetic values cross the boundary. Text paints over a metric
  // in the site's original font, keeping control sizes and responsive placement.
  const label = (node, text, family, color) => {
    if (!node) return;
    const texts = [...node.childNodes].filter(child => child.nodeType === 3 && child.nodeValue.trim());
    if (texts.length !== 1) return;
    const original = texts[0];
    const range = doc.createRange();
    range.selectNodeContents(original);
    const width = range.getBoundingClientRect().width;
    const start = original.nodeValue.search(/\S/);
    const end = original.nodeValue.trimEnd().length;
    range.setStart(original, start);
    range.setEnd(original, end);
    const space = /^\s/.test(original.nodeValue) ? Math.max(0, width - range.getBoundingClientRect().width) : 0;
    const box = doc.createElement('span');
    box.className = 'profile-appearance-label';
    box.style.width = width + 'px';
    const metric = doc.createElement('span');
    metric.className = 'profile-appearance-metric';
    metric.setAttribute('aria-hidden', 'true');
    const visual = doc.createElement('span');
    visual.className = 'profile-appearance-text';
    visual.textContent = text || original.nodeValue.trim();
    if (space) visual.style.paddingLeft = space + 'px';
    if (family) visual.style.fontFamily = family;
    if (color) visual.style.color = color;
    box.append(metric, visual);
    original.replaceWith(box);
    restore.push(() => box.replaceWith(original));
  };
  const colours = { ...appearance.colours };
  for (const [name, value] of Object.entries(colours)) {
    // Keep the pre-existing opaque page palette; new translucent cosmetics are
    // scoped to the header, never the source editor or other trusted controls.
    if (colour(value, 0.95)) set(doc.documentElement, name, value);
    set(header, name, value);
  }
  if (appearance.headerBackground) set(header, 'background-color', appearance.headerBackground);
  const warning = header.querySelector('.header__age-warning');
  if (warning && appearance.warning) {
    const original = [...warning.childNodes];
    const value = replacementText(appearance.warning.parts, warning.textContent);
    if (value) {
      warning.replaceChildren(doc.createTextNode(value));
      restore.push(() => warning.replaceChildren(...original));
    }
    set(warning, 'color', appearance.warning.color);
    set(warning, 'background-color', appearance.warning.background);
    set(warning, 'font-family', appearance.warning.font);
    if (appearance.warning.fontSize) set(warning, 'font-size', appearance.warning.fontSize + 'px');
  }
  const title = header.querySelector('#title');
  if (title) {
    set(header.querySelector('h1 > a'), 'background-color', appearance.bannerBackground);
    for (const [selector, replacement, family, color] of [
      ['.show-desktop', appearance.text, appearance.font, appearance.titleColor],
      ['.show-mobile', appearance.mobileText || appearance.text, appearance.mobileFont, appearance.mobileColor],
    ]) {
      const node = title.querySelector(selector);
      label(node, replacement, family, color);
    }
    if (appearance.mascot)
      for (const image of title.querySelectorAll('img.mascot')) {
        const frame = doc.createElement('iframe');
        frame.className = 'mascot profile-custom-mascot';
        frame.setAttribute('sandbox', '');
        frame.setAttribute('aria-hidden', 'true');
        frame.tabIndex = -1;
        frame.referrerPolicy = 'no-referrer';
        frame.srcdoc = decorativeDocument(appearance.mascot, baseUrl);
        image.before(frame);
        set(image, 'display', 'none');
        temporary.push(frame);
      }
  }
  for (const [key, selector] of Object.entries(navigation)) {
    const node = header.querySelector(selector), style = appearance.navigation?.[key];
    if (!node || !style) continue;
    label(node, replacementText(style.parts, node.textContent), style.font, style.color);
    set(node, 'color', style.color);
    set(node, 'background-color', style.background);
  }
  if (appearance.background) {
    const frame = doc.createElement('iframe');
    frame.className = 'profile-decorative-background';
    frame.setAttribute('sandbox', '');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.referrerPolicy = 'no-referrer';
    frame.srcdoc = decorativeDocument(appearance.background, baseUrl, 'cover');
    doc.body.prepend(frame);
    temporary.push(frame);
    const sync = () => {
      frame.style.top = Math.max(0, header.getBoundingClientRect().bottom) + 'px';
    };
    const observer = new doc.defaultView.ResizeObserver(sync);
    observer.observe(header);
    doc.defaultView.addEventListener('scroll', sync, { passive: true });
    sync();
    restore.push(() => {
      observer.disconnect();
      doc.defaultView.removeEventListener('scroll', sync);
    });
  }
  header.classList.add('profile-appearance');
  restore.push(() => header.classList.remove('profile-appearance'));
  return () => {
    for (const node of temporary) node.remove();
    for (const revert of restore.reverse()) revert();
  };
}
