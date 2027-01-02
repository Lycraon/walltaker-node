// This module is shared by all write services and the read-only audit tool.
// HTML parsing is injected so each service resolves its own declared parser.
export const LIMITS = Object.freeze({
  flair: 30,
  terms: 4000,
  profile: 10000,
  comment: 2000,
  message: 4000,
  label: 255,
  username: 100,
  email: 255,
  css: 10000,
  generic: 4000,
  tags: 10000,
  url: 4096,
  snapshot: 100000,
});
export const MARKDOWN_MARKER = '<!-- walltaker:markdown -->\n';
export const INVISIBLE_PATTERN =
  '[\\u00ad\\u034f\\u061c\\u115f\\u1160\\u17b4\\u17b5\\u180b-\\u180f\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u206f\\u2800\\u3164\\ufe00-\\ufe0f\\ufeff\\uffa0\\u{e0000}-\\u{e007f}\\u{e0100}-\\u{e01ef}]';
const invisible = new RegExp(INVISIBLE_PATTERN, 'u');
const letter = /[\p{L}\p{M}]/u;
const joiningScript =
  /[\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const wordBreakScript = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const emoji = /[\p{Extended_Pictographic}\p{Emoji_Presentation}]/u;
export class ContentValidationError extends Error {
  status = 422;
  constructor(message, reasons = []) {
    super(message);
    this.reasons = reasons;
  }
}
function characters(value) {
  const chars = Array.from(value);
  let suspicious = 0,
    tags = 0,
    run = 0,
    longestRun = 0,
    visible = 0;
  for (let i = 0; i < chars.length; i++) {
    const char = chars[i],
      cp = char.codePointAt(0);
    if (cp >= 0xe0000 && cp <= 0xe007f) tags++;
    let suspect = invisible.test(char);
    // Preserve ordinary Persian/Indic joining and valid emoji ligatures.
    if (cp === 0x200c || cp === 0x200d) {
      let previous = i - 1,
        next = i + 1;
      while (previous >= 0 && /[\uFE0E\uFE0F\p{Emoji_Modifier}]/u.test(chars[previous])) previous--;
      while (next < chars.length && /[\uFE0E\uFE0F]/u.test(chars[next])) next++;
      const a = chars[previous] || '',
        b = chars[next] || '';
      if (
        (letter.test(a) && letter.test(b) && (joiningScript.test(a) || joiningScript.test(b))) ||
        (cp === 0x200d && emoji.test(a) && emoji.test(b))
      )
        suspect = false;
    }
    if ((cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef)) {
      const previous = chars[i - 1] || '';
      if (
        emoji.test(previous) ||
        /\p{Script=Han}/u.test(previous) ||
        (/[0-9#*]/u.test(previous) && chars[i + 1] === '\u20e3')
      )
        suspect = false;
    }
    if (cp === 0x200b && wordBreakScript.test(chars[i - 1] || '') && wordBreakScript.test(chars[i + 1] || ''))
      suspect = false;
    if (((cp >= 0x180b && cp <= 0x180d) || cp === 0x180f) && /\p{Script=Mongolian}/u.test(chars[i - 1] || ''))
      suspect = false;
    if (suspect) {
      suspicious++;
      run++;
      longestRun = Math.max(longestRun, run);
    } else {
      run = 0;
      if (!/\s/u.test(char) && !invisible.test(char)) visible++;
    }
  }
  return {
    characters: chars.length,
    bytes: Buffer.byteLength(value, 'utf8'),
    suspicious,
    tags,
    longestRun,
    visible,
  };
}
export function revealInvisible(value) {
  return Array.from(String(value))
    .map((char) =>
      invisible.test(char) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(char)
        ? `[U+${char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}]`
        : char,
    )
    .join('');
}
export function createContentPolicy(parseHTML) {
  if (typeof parseHTML !== 'function') throw Error('An HTML parser is required for content validation.');
  function inspect(
    value,
    kind = 'generic',
    { maxCharacters = LIMITS[kind] || LIMITS.generic, maxBytes = maxCharacters * 4 } = {},
  ) {
    if (typeof value !== 'string')
      return { valid: false, reasons: ['must be text'], characters: 0, bytes: 0, suspicious: 0 };
    const measured =
      kind === 'profile' && value.startsWith(MARKDOWN_MARKER) ? value.slice(MARKDOWN_MARKER.length) : value;
    const bytes = Buffer.byteLength(measured, 'utf8');
    if (bytes > maxBytes || measured.length > maxCharacters * 2) {
      let count = 0;
      for (const _character of measured) count++;
      return {
        valid: false,
        reasons: [`exceeds ${maxCharacters} characters or ${maxBytes} UTF-8 bytes`],
        characters: count,
        bytes,
        suspicious: 0,
        tags: 0,
        longestRun: 0,
      };
    }
    const metrics = characters(measured),
      reasons = [];
    if (metrics.characters > maxCharacters) reasons.push(`exceeds ${maxCharacters} characters`);
    if (metrics.bytes > maxBytes) reasons.push(`exceeds ${maxBytes} UTF-8 bytes`);
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(value))
      reasons.push('contains invalid control characters');
    if (/[\u202d\u202e]/u.test(value)) reasons.push('contains bidirectional override controls');
    const samples = [metrics],
      text = [];
    // Bound parser work on already-oversized input; scanners report its size
    // without parsing arbitrarily large hostile HTML.
    if (metrics.bytes <= Math.max(maxBytes, 400000)) {
      const tree = parseHTML(value, { decodeEntities: true });
      const pending = [tree];
      while (pending.length) {
        const node = pending.pop();
        if (node.type === 'text') {
          text.push(node.data || '');
          if (/[\u202d\u202e]/u.test(node.data || ''))
            reasons.push('contains bidirectional override controls');
        }
        for (const attribute of Object.values(node.attribs || {})) {
          samples.push(characters(attribute));
          if (/[\u202d\u202e]/u.test(attribute)) reasons.push('contains bidirectional override controls');
        }
        for (let i = (node.children?.length || 0) - 1; i >= 0; i--) pending.push(node.children[i]);
      }
      samples.push(characters(text.join('')));
    }
    for (const item of samples) {
      if (item.tags) reasons.push('contains prohibited Unicode Tag characters');
      if (
        item.longestRun >= 8 ||
        item.suspicious > 32 ||
        (item.suspicious >= 8 && item.suspicious / Math.max(1, item.characters) > 0.15)
      )
        reasons.push('contains excessive invisible or bidirectional formatting characters');
      if (item.suspicious && item.suspicious / Math.max(1, item.suspicious + item.visible) > 0.6)
        reasons.push('consists almost entirely of invisible characters');
    }
    // Literal tag characters are always rejected, including oversized sources.
    if (metrics.tags) reasons.push('contains prohibited Unicode Tag characters');
    return {
      ...metrics,
      suspicious: Math.max(...samples.map((s) => s.suspicious)),
      reasons: [...new Set(reasons)],
      valid: reasons.length === 0,
    };
  }
  function validate(value, kind = 'generic', options) {
    const result = inspect(value, kind, options);
    if (!result.valid)
      throw new ContentValidationError(`Content ${result.reasons.join('; ')}.`, result.reasons);
    return value;
  }
  function command(operation, input) {
    const opaque = new Set([
      'password',
      'password_confirmation',
      'current_password',
      'request_key',
      'token',
      'api_key',
      'expected_content',
    ]);
    function walk(object, depth = 0, policy = false) {
      if (depth > 12) throw new ContentValidationError('Content nesting is too deep.');
      if (!object || typeof object !== 'object') return;
      for (const [field, value] of Object.entries(object)) {
        if (opaque.has(field)) continue;
        if (typeof value === 'string') {
          let kind =
            field === 'terms'
              ? 'terms'
              : field === 'flair'
                ? 'flair'
                : field === 'content'
                  ? /profile/.test(operation)
                    ? 'profile'
                    : /comment/.test(operation)
                      ? 'comment'
                      : 'message'
                  : field === 'details'
                    ? /scoop/.test(operation)
                      ? 'message'
                      : 'profile'
                    : field === 'html'
                      ? 'profile'
                      : /css/.test(field)
                        ? 'css'
                        : field === 'username'
                          ? 'username'
                          : field === 'email'
                            ? 'email'
                            : /^(?:name|title|label|link_name|client_name|platform|device_type|section|icon_name|emoji|custom_url|theme)$/.test(
                                  field,
                                )
                              ? 'label'
                              : /url$/.test(field)
                                ? 'url'
                                : /^(?:tags|blacklist|global_blacklist|normal_tags|perverted_tags)$/.test(field)
                                  ? 'tags'
                                  : 'generic';
          validate(
            value,
            kind,
            field === 'text' && /reaction/.test(operation)
              ? { maxCharacters: 255, maxBytes: 1020 }
              : policy && field === 'blacklist'
                ? { maxCharacters: 20000, maxBytes: 80000 }
                : undefined,
          );
        } else walk(value, depth + 1, policy || field === 'policy' || field === 'expected_policy');
      }
    }
    walk(input);
  }
  return { inspect, validate, command };
}
