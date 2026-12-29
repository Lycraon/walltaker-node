import { Controller } from '@hotwired/stimulus';
export default class extends Controller {
  static targets = ['csseditor', 'editor', 'saveBtnText', 'preview', 'status'];
  static values = { saveUrl: String, sourceUrl: String };
  async connect() {
    this.editorTarget.disabled = true;
    try {
      const response = await fetch(this.sourceUrlValue, {
        headers: { accept: 'application/json' },
        cache: 'no-store',
        redirect: 'error',
      });
      if (!response.ok) {
        const error = await response.json();
        throw Error(error.message || 'Unable to load original source.');
      }
      const source = await response.json();
      this.editorTarget.value = source.content;
      this.csseditorTarget.value = source.css_source;
      this.profileId = source.profile_id;
      this.revision = source.updated_at;
      this.editorTarget.disabled = false;
      this.statusTarget.textContent =
        'Original source loaded. CSS is stored separately and is never applied.';
    } catch (error) {
      this.statusTarget.textContent = error.message || 'Source could not be loaded. Reload before editing.';
    }
  }
  async save() {
    if (this.editorTarget.disabled || !window.confirm('Save this profile?')) return;
    const body = new FormData();
    body.set('user[details]', this.editorTarget.value);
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
      });
      if (!response.ok) throw Error('Profile could not be saved; check its size and invisible characters.');
      this.saveBtnTextTarget.textContent = 'Saved';
      this.previewTarget.reload();
      await this.connect();
    } catch (error) {
      this.statusTarget.textContent = error.message;
    }
  }
}
