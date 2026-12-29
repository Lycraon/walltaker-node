import { Controller } from '@hotwired/stimulus';
export default class extends Controller {
  static targets = ['kind', 'id', 'output', 'reveal', 'status'];
  static values = { url: String };
  open(event) {
    event.preventDefault();
    location.href =
      '/mod_tools/content/' +
      encodeURIComponent(this.kindTarget.value) +
      '/' +
      encodeURIComponent(this.idTarget.value);
  }
  async load() {
    if (this.source != null) return this.source;
    const response = await fetch(this.urlValue, {
      headers: { accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
    });
    if (!response.ok) throw Error('Original source could not be loaded. Reopen this viewer.');
    this.source = (await response.json()).source;
    return this.source;
  }
  async toggle() {
    try {
      const source = await this.load();
      this.outputTarget.textContent = this.revealTarget.checked
        ? Array.from(source)
            .map((char) =>
              /[\p{Cf}\p{Variation_Selector}\u034f\u115f\u1160\u17b4\u17b5\u2800\u3164\uffa0]/u.test(char)
                ? '[U+' + char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') + ']'
                : char,
            )
            .join('')
        : source;
    } catch (error) {
      this.statusTarget.textContent = error.message;
    }
  }
  async copy() {
    try {
      await navigator.clipboard.writeText(await this.load());
      this.statusTarget.textContent = 'Copied the exact source page.';
    } catch (error) {
      this.statusTarget.textContent = error.message;
    }
  }
  confirm(event) {
    if (!window.confirm('Preserve the original in forensic evidence and clear this field?'))
      event.preventDefault();
  }
}
