import { Controller } from '@hotwired/stimulus';
import { refreshProfileSurface } from '../../../apps/web/frontend/profile-surface.js';

export default class extends Controller {
  static targets = ['csseditor', 'editor', 'htmlCode', 'cssCode', 'saveBtnText', 'preview', 'status'];
  static values = { saveUrl: String, sourceUrl: String, workerUrl: String };

  async connect() {
    this.abort = new AbortController();
    this.editorTarget.disabled = this.csseditorTarget.disabled = true;
    const code = import('../../../apps/web/frontend/profile-code-editor.js');
    // Attach a rejection handler immediately; editing remains usable if the code
    // editor module cannot load, without ever rendering source as HTML.
    const module = code.catch(() => null);
    try {
      const source = await this.readSource();
      if (this.abort.signal.aborted) return;
      this.applySource(source);
      this.editorTarget.disabled = this.csseditorTarget.disabled = false;
      const tools = await module;
      if (this.abort.signal.aborted) return;
      if (tools) {
        this.codeEditors = [
          tools.mountCodeEditor(this.htmlCodeTarget, this.editorTarget, 'html', this.workerUrlValue, () =>
            this.save(),
          ),
          tools.mountCodeEditor(this.cssCodeTarget, this.csseditorTarget, 'css', this.workerUrlValue, () =>
            this.save(),
          ),
        ];
        this.statusTarget.hidden = true;
      } else
        this.statusTarget.textContent =
          'Code highlighting is unavailable. Both source fields can still be edited and saved.';
    } catch (error) {
      if (!this.abort.signal.aborted)
        this.statusTarget.textContent = error.message || 'Source could not be loaded. Reload before editing.';
    }
  }
  async readSource() {
    const response = await fetch(this.sourceUrlValue, {
      headers: { accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      signal: this.abort.signal,
    });
    const source = await response.json();
    if (!response.ok) throw Error(source.message || 'Unable to load original source.');
    return source;
  }
  applySource(source) {
    this.editorTarget.value = source.content;
    this.csseditorTarget.value = source.css_source || '';
    this.codeEditors?.[0].setValue(source.content);
    this.codeEditors?.[1].setValue(source.css_source || '');
    this.profileId = source.profile_id;
    this.revision = source.updated_at;
  }
  async save() {
    if (
      this.saving ||
      this.editorTarget.disabled ||
      !window.confirm('Are you sure you want to save? This will overwrite your current profile.')
    )
      return;
    this.saving = true;
    this.editorTarget.disabled = this.csseditorTarget.disabled = true;
    this.codeEditors?.forEach((editor) => editor.setReadOnly(true));
    const body = new FormData();
    body.set('user[details]', this.editorTarget.value);
    body.set('user[css_source]', this.csseditorTarget.value);
    body.set('profile_id', this.profileId || '');
    body.set('profile_updated_at', this.revision || '');
    body.set('_method', 'patch');
    try {
      const response = await fetch(this.saveUrlValue, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'x-csrf-token': document.querySelector('meta[name="csrf-token"]').content,
        },
        body,
        redirect: 'error',
        signal: this.abort.signal,
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw Error(result.message || 'Profile could not be saved; check its size and invisible characters.');
      }
      this.applySource(await this.readSource());
      if (this.previewTarget.localName === 'iframe')
        await refreshProfileSurface(
          this.previewTarget,
          this.previewTarget.dataset.profileContentRefreshUrlValue,
        );
      else this.previewTarget.reload();
      this.saveBtnTextTarget.textContent = 'Saved!';
      this.statusTarget.hidden = true;
    } catch (error) {
      if (!this.abort.signal.aborted) {
        this.statusTarget.hidden = false;
        this.statusTarget.textContent = error.message;
      }
    } finally {
      this.saving = false;
      this.editorTarget.disabled = this.csseditorTarget.disabled = false;
      this.codeEditors?.forEach((editor) => editor.setReadOnly(false));
    }
  }
  disconnect() {
    this.abort?.abort();
    this.codeEditors?.forEach((editor) => editor.dispose());
    this.codeEditors = null;
  }
}
