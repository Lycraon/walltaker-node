import { html, empty, hidden } from './html.js';
export function contentSource(v) {
  const source = v.source;
  const root = source ? `/mod_tools/content/${source.kind}/${source.id}` : '';
  const query = (values = {}) =>
    '?' + new URLSearchParams({ field: source.field, revision: source.revision, ...values });
  return html`<section
    class="content-source"
    data-controller="content-source"
    data-content-source-url-value="${source ? root + query({ format: 'json', offset: source.offset }) : ''}"
  >
    <h2>Inspect original stored content</h2>
    <p>
      Source is plain text. It never runs HTML, CSS, scripts, SVG or embedded media. No automatic changes are
      made.
    </p>
    <form method="get" action="/mod_tools/content" data-action="submit->content-source#open">
      <label
        >Table<select data-content-source-target="kind">
          ${Object.keys(v.sourceChoices).map((kind) => html`<option value="${kind}">${kind}</option>`)}
        </select></label
      >
      <label
        >Record ID<input
          type="text"
          inputmode="numeric"
          pattern="[0-9]+"
          required
          data-content-source-target="id"
      /></label>
      <button>Inspect</button>
    </form>
    ${
      source
        ? html`<h3>${source.kind} #${source.id} — ${source.field}</h3>
            <nav>
              ${v.sourceChoices[source.kind].fields.map((field) => html`<a href="${root + query({ field, revision: source.revision })}">${field}</a> `)}
            </nav>
            <dl>
              <dt>Total characters</dt>
              <dd>${source.characters}</dd>
              <dt>Total UTF-8 bytes</dt>
              <dd>${source.bytes}</dd>
              <dt>Suspicious invisible characters in this source page (including character references)</dt>
              <dd>${source.suspicious_invisible_in_page ?? source.invisible_count}</dd>
              <dt>Literal invisible/format characters in the complete source</dt>
              <dd>${source.invisible_count} (includes legitimate joiners)</dd>
            </dl>
            ${(source.findings || []).map((finding) => html`<p>${finding}</p>`)}
            <p>Displaying characters ${source.offset + 1}–${source.next_offset} of ${source.characters}.</p>
            <label
              ><input
                type="checkbox"
                checked
                data-content-source-target="reveal"
                data-action="content-source#toggle"
              />
              Show invisible characters as Unicode code points</label
            >
            <pre data-content-source-target="output">${v.revealedSource}</pre>
            <button data-action="content-source#copy">Copy this source page exactly</button>
            <a href="${root + query({ format: 'download' })}" data-turbo="false"
              >Export complete original source</a
            >
            ${source.offset > 0 ? html`<a href="${root + query({ offset: Math.max(0, source.offset - 32768) })}">Previous source page</a>` : empty}
            ${source.next_offset < source.characters ? html`<a href="${root + query({ offset: source.next_offset })}">Next source page</a>` : empty}
            ${
              source.can_quarantine
                ? html`<form
                    method="post"
                    action="${root + '/quarantine'}"
                    data-action="submit->content-source#confirm"
                  >
                    ${hidden('authenticity_token', v.csrf)}${hidden('field', source.field)}${hidden('revision', source.revision)}
                    <label>Reason<input name="reason" maxlength="4000" required /></label
                    ><button>Archive original and quarantine this field</button>
                    <p>
                      This explicit action preserves the exact source in append-only forensic evidence before
                      clearing the selected field.
                    </p>
                  </form>`
                : empty
            }`
        : empty
    }
    <p role="status" data-content-source-target="status"></p>
  </section>`;
}
