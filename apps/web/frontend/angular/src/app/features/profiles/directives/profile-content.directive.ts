import { afterRenderEffect, DestroyRef, Directive, ElementRef, inject, input } from '@angular/core';

// Only profileValues' sanitized, domain-filtered HTML supplies this input.
// Append it beside the Angular toolbar so custom CSS child selectors keep
// matching without an extra wrapper around the user's description.
@Directive({ selector: '[profileContent]', standalone: true })
export class ProfileContentDirective {
  readonly profileContent = input.required<string>();
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private nodes: Node[] = [];
  private previous?: string;
  constructor() {
    afterRenderEffect(() => {
      const html = this.profileContent();
      if (html === this.previous) return;
      this.nodes.forEach((node) => node.parentNode?.removeChild(node));
      const template = document.createElement('template');
      template.innerHTML = html;
      this.nodes = [...template.content.childNodes];
      this.element.append(template.content);
      this.previous = html;
    });
    inject(DestroyRef).onDestroy(() => {
      this.nodes = [];
    });
  }
}
