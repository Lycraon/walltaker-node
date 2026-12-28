import { inject, Pipe, PipeTransform } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';

@Pipe({ name: 'terms', standalone: true })
export class TermsPipe implements PipeTransform {
  private readonly sanitizer = inject(DomSanitizer);
  transform(html: string) {
    // Only the server's text sanitizers supply this field. Preserve their
    // allowed formatting; raw terms and arbitrary backend HTML are never sent.
    return this.sanitizer.bypassSecurityTrustHtml(html);
  }
}
