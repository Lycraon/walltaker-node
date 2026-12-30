import { Controller } from '@hotwired/stimulus';

export default class extends Controller {
  static targets = ['input', 'count', 'status'];
  static values = { sourceUrl: String };

  async connect() {
    this.inputTarget.disabled = true;
    try {
      const response = await fetch(this.sourceUrlValue, {
        headers: { accept: 'application/json' },
        cache: 'no-store',
        redirect: 'error',
      });
      const source = await response.json();
      if (!response.ok) throw Error(source.message || 'Unable to load original source.');
      const marker = '<!-- walltaker:markdown -->\n';
      this.inputTarget.value = source.content.startsWith(marker)
        ? source.content.slice(marker.length)
        : source.content;
      this.inputTarget.disabled = false;
      this.statusTarget.textContent = '';
      this.statusTarget.hidden = true;
      this.updateCount();
    } catch (error) {
      this.statusTarget.hidden = false;
      this.statusTarget.textContent = error.message || 'Source could not be loaded.';
    }
  }
  prepareFormData(event) {
    event.formData.set('user[details]', this.inputTarget.value);
  }

  bold() {
    this.wrapSelection('**', '**', 'bold text');
  }

  italic() {
    this.wrapSelection('_', '_', 'italic text');
  }

  underline() {
    this.wrapSelection('++', '++', 'underlined text');
  }

  strikethrough() {
    this.wrapSelection('~~', '~~', 'struck text');
  }

  heading() {
    this.prefixLines('## ', 'Heading');
  }

  inlineCode() {
    this.wrapSelection('`', '`', 'code');
  }

  quote() {
    this.prefixLines('> ', 'Quote');
  }

  bulletedList() {
    this.prefixLines('- ', 'List item');
  }

  confirmSave(event) {
    if (this.inputTarget.disabled) {
      event.preventDefault();
      return;
    }
    if (Array.from(this.inputTarget.value).length > 10000) {
      event.preventDefault();
      this.inputTarget.setCustomValidity('Profile descriptions allow at most 10,000 characters.');
      this.inputTarget.reportValidity();
      return;
    }
    if (!window.confirm('Are you sure you want to save? This will overwrite your current profile.')) {
      event.preventDefault();
    }
  }

  link() {
    const input = this.inputTarget;
    const label = input.value.slice(input.selectionStart, input.selectionEnd) || 'link text';
    const rawUrl = window.prompt('Enter a link beginning with https:// or http://');
    if (!rawUrl) return;

    let url;
    try {
      url = new URL(rawUrl);
    } catch (_error) {
      window.alert('That link is not a valid URL.');
      return;
    }

    if (!['http:', 'https:'].includes(url.protocol)) {
      window.alert('Only http:// and https:// links are supported.');
      return;
    }

    const markup = `[${label}](${url.href.replaceAll(')', '%29')})`;
    this.replaceSelection(markup, 1, label.length);
  }

  wrapSelection(before, after, placeholder) {
    const input = this.inputTarget;
    const selected = input.value.slice(input.selectionStart, input.selectionEnd) || placeholder;
    this.replaceSelection(`${before}${selected}${after}`, before.length, selected.length);
  }

  prefixLines(prefix, placeholder) {
    const input = this.inputTarget;
    const selected = input.value.slice(input.selectionStart, input.selectionEnd) || placeholder;
    const markup = selected
      .split(/\r?\n/)
      .map((line) => `${prefix}${line}`)
      .join('\n');
    this.replaceSelection(markup, prefix.length, markup.length - prefix.length);
  }

  replaceSelection(markup, selectionOffset, selectionLength) {
    const input = this.inputTarget;
    const start = input.selectionStart;
    const end = input.selectionEnd;

    input.setRangeText(markup, start, end, 'end');
    input.focus();
    input.setSelectionRange(start + selectionOffset, start + selectionOffset + selectionLength);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  updateCount() {
    this.inputTarget.setCustomValidity('');
    this.countTarget.textContent = Array.from(this.inputTarget.value).length.toLocaleString();
  }
}
