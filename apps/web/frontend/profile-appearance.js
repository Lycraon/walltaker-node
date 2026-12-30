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
const rgb = (value) => {
  const match = /^rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/.exec(
    value || '',
  );
  if (!match || Number(match[4] ?? 1) < 0.95) return null;
  const channels = match.slice(1, 4).map(Number);
  return channels.every((channel) => channel >= 0 && channel <= 255) ? channels : null;
};
const font = (value) => (value && value.length < 512 && !/[\u0000-\u001f<>;{}]/u.test(value) ? value : null);
const escapeAttribute = (value) =>
  value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
  );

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
    if (rgb(value)) colours[name] = value;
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
    if (replacement) return { text: replacement, style };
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
    return Array.from(text).length <= 100 ? { text, style: prefix ? before : after } : null;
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
  return {
    colours,
    bodyFont: font(computed(doc.documentElement).fontFamily),
    text,
    mobileText: mobile ? generated(mobile)?.text || null : null,
    mascot,
    background: contentURL(body.backgroundImage, baseUrl),
    headerBackground: rgb(header.backgroundColor) ? header.backgroundColor : null,
    font: font(headingStyle.fontFamily),
    fontSize: Math.min(64, Math.max(20, parseFloat(headingStyle.fontSize) || 48)),
  };
}

export function applyAppearance(doc, appearance, baseUrl) {
  const header = doc.querySelector('body > header');
  if (!header || !appearance) return () => {};
  const restore = [],
    temporary = [];
  const set = (node, property, value) => {
    if (value == null) return;
    const previous = node.style.getPropertyValue(property),
      priority = node.style.getPropertyPriority(property);
    node.style.setProperty(property, value);
    restore.push(() =>
      previous ? node.style.setProperty(property, previous, priority) : node.style.removeProperty(property),
    );
  };
  // Preserve the application's semantic colors (including empty/unread bells)
  // and responsive typography. Only bounded theme values cross the boundary.
  const colours = { ...appearance.colours };
  for (const [name, value] of Object.entries(colours)) set(doc.documentElement, name, value);
  set(doc.documentElement, 'font-family', appearance.bodyFont);
  if (appearance.headerBackground) set(header, 'background-color', appearance.headerBackground);
  const title = header.querySelector('#title');
  if (title) {
    for (const [selector, replacement] of [
      ['.show-desktop', appearance.text],
      ['.show-mobile', appearance.mobileText || appearance.text],
    ]) {
      const node = title.querySelector(selector);
      if (!node || !replacement) continue;
      const texts = [...node.childNodes].filter((child) => child.nodeType === 3);
      if (!texts.length) continue;
      for (let index = 0; index < texts.length; index++) {
        const before = texts[index].nodeValue;
        texts[index].nodeValue = index === 0 ? replacement : '';
        restore.push(() => {
          texts[index].nodeValue = before;
        });
      }
    }
    if (appearance.text) {
      set(header.querySelector('h1'), 'font-family', appearance.font);
      set(header.querySelector('h1'), 'font-size', appearance.fontSize + 'px');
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
