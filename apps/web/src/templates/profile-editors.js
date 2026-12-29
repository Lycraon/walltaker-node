import { html, userPath, hidden } from './html.js';
export function markdownEditor(v) {
  return html`<div
    class="details__container markdown-editor"
    data-controller="markdown-editor"
    data-markdown-editor-source-url-value="${userPath(v.targetUser) + '/profile-source'}"
  >
    <form
      method="post"
      action="/users/${v.targetUser.id}"
      data-action="submit->markdown-editor#confirmSave formdata->markdown-editor#prepareFormData"
    >
      ${hidden('authenticity_token', v.csrf)}${hidden('_method', 'patch')}
      <div class="task-tools small">
        <div class="left">
          <a href="${userPath(v.targetUser)}" title="Cancel editing" class="no-underline">Cancel</a>
        </div>
        <div class="right">
          <a href="${userPath(v.targetUser)}/toggle_details_mode" data-turbo="false">HTML Mode</a
          ><input type="submit" name="commit" value="Save" />
        </div>
      </div>
      <div class="markdown-editor__surface">
        <div class="markdown-editor__toolbar" role="toolbar" aria-label="Markdown formatting">
          <button type="button" title="Bold" aria-label="Bold" data-action="markdown-editor#bold">
            <strong>B</strong>
          </button>
          <button type="button" title="Italic" aria-label="Italic" data-action="markdown-editor#italic">
            <em>I</em>
          </button>
          <button
            type="button"
            class="markdown-editor__underline"
            title="Underline"
            aria-label="Underline"
            data-action="markdown-editor#underline"
          >
            U
          </button>
          <button
            type="button"
            title="Strikethrough"
            aria-label="Strikethrough"
            data-action="markdown-editor#strikethrough"
          >
            <s>S</s>
          </button>
          <span class="markdown-editor__divider" aria-hidden="true"></span>
          <button type="button" title="Heading" aria-label="Heading" data-action="markdown-editor#heading">H</button>
          <button type="button" title="Link" aria-label="Link" data-action="markdown-editor#link">
            <ion-icon role="presentation" name="link-outline"></ion-icon>
          </button>
          <button type="button" title="Inline code" aria-label="Inline code" data-action="markdown-editor#inlineCode">
            <ion-icon role="presentation" name="code-slash-outline"></ion-icon>
          </button>
          <button type="button" title="Quote" aria-label="Quote" data-action="markdown-editor#quote">
            <ion-icon role="presentation" name="chevron-forward-outline"></ion-icon>
          </button>
          <button
            type="button"
            title="Bulleted list"
            aria-label="Bulleted list"
            data-action="markdown-editor#bulletedList"
          >
            <ion-icon role="presentation" name="list-outline"></ion-icon>
          </button>
          <span class="markdown-editor__divider" aria-hidden="true"></span>
        </div>

        <textarea
          disabled
          name="user[details]"
          id="user_details"
          maxlength="20000"
          data-markdown-editor-target="input"
          data-action="input->markdown-editor#updateCount"
          spellcheck="true"
          aria-label="Profile description in Markdown"
        ></textarea>
        <p role="status" data-markdown-editor-target="status">Loading original source…</p>

        <div class="markdown-editor__footer">
          <span>Markdown formatting supported.</span>
          <span><span data-markdown-editor-target="count">0</span> / 10000</span>
        </div>
      </div>
    </form>
  </div>`;
}
export function advancedEditor(v) {
  return html`<section
    class="wall_editor"
    data-controller="wall-editor"
    data-wall-editor-source-url-value="${userPath(v.targetUser) + '/profile-source'}"
    data-wall-editor-save-url-value="${'/users/' + v.targetUser.id}"
  >
    <p>Custom CSS and embedded frames are disabled. HTML uses the safe profile formatting allowlist.</p>
    <div class="task-tools">
      <a href="${userPath(v.targetUser)}">Back</a>
      <button type="button" data-action="wall-editor#save">
        <span data-wall-editor-target="saveBtnText">Save</span>
      </button>
      <a href="${userPath(v.targetUser)}/toggle_details_mode" data-turbo="false">Simple Mode</a>
    </div>
    <p role="status" data-wall-editor-target="status">Loading original source…</p>
    <label
      >HTML source<textarea rows="22" spellcheck="false" data-wall-editor-target="editor"></textarea>
    </label>
    <label
      >Stored CSS (disabled)<textarea
        rows="8"
        spellcheck="false"
        readonly
        data-wall-editor-target="csseditor"
      ></textarea>
    </label>
    <turbo-frame
      id="wall"
      src="${'/users/' + v.targetUser.id + '/details'}"
      class="preview"
      data-wall-editor-target="preview"
    ></turbo-frame>
  </section>`;
}
