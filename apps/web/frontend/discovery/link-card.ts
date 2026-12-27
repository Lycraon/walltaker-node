import {
  ChangeDetectionStrategy,
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  inject,
  input,
  Pipe,
  PipeTransform,
} from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import type { LinkCard } from './model.js';

@Pipe({ name: 'terms', standalone: true })
export class TermsPipe implements PipeTransform {
  private readonly sanitizer = inject(DomSanitizer);
  transform(html: string) {
    // Only the server's linkTerms sanitizer supplies this field. Preserve its
    // allowed formatting; raw terms and arbitrary backend HTML are never sent.
    return this.sanitizer.bypassSecurityTrustHtml(html);
  }
}

@Component({
  selector: 'walltaker-link-card',
  standalone: true,
  imports: [TermsPipe],
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  preserveWhitespaces: true,
  host: { class: 'link--anchor-shade-container clickable', '[attr.id]': 'linkId' },
  template: `
    <turbo-cable-stream-source channel="Turbo::StreamsChannel" [attr.signed-stream-name]="card().signedStream"></turbo-cable-stream-source>
    <a class="link--anchor-shade" [href]="card().href" [attr.aria-label]="'Open link ' + card().id + ' for ' + card().username"></a>
    <div class="link-card__content">
    @if (card().expired) {
      <div class="accent-block accent-block--link"><div class="accent-block__charm">Expired link</div></div>
    }
    <div class="link" [attr.data-feed-number]="card().feedNumber">
      @if (card().thumbnail) { <div class="link--backdrop"><img [src]="card().thumbnail" alt="" loading="lazy" /></div> }
      <div class="link--presence">
        <strong [class.online]="card().online" [class.offline]="!card().online">{{ card().status }}
          @if (card().connected) { <ion-icon role="presentation" name="pulse-sharp"></ion-icon> }
        </strong>
      </div>
      <div class="link--expires">
        @if (card().neverExpires) { <em><ion-icon role="presentation" name="infinite"></ion-icon> Never expires</em> }
        @else if (card().expired) { <strong>Expired:</strong> {{ card().expires }} }
        @else { <strong>Expires:</strong> in {{ card().expiryDistance }} }
      </div>
      @if (card().theme || card().minScore > 0) {
        <div class="link--theme"><strong><ion-icon role="presentation" name="pricetag-outline"></ion-icon>Theme</strong>
          <span>{{ card().theme }} @if (card().minScore > 0) { score:>{{ card().minScore }} }</span>
        </div>
      }
      @if (card().abilities.length) {
        <div class="link--abilities"><strong><ion-icon role="presentation" name="sparkles"></ion-icon>Abilities</strong>
          @for (ability of card().abilities; track ability.name) {
            <span [title]="ability.name">
              @if (ability.mascot) { <img [src]="ability.mascot" class="mascot" width="22" height="22" alt="Lizard" /> }
              @else { <ion-icon role="presentation" [attr.name]="ability.icon"></ion-icon> }
            </span>
          }
        </div>
      }
      <div class="link--blacklist"><strong><ion-icon role="presentation" name="cut"></ion-icon>Blacklist</strong>
        <div>@for (tag of card().blacklist; track $index) { <span>{{ tag }}</span> } @empty { No Blacklisted Tags }</div>
      </div>
      <div class="link--terms"><blockquote>
        @if (card().interests.length) {
          <div class="kink_tools"><div class="kinks">
            @for (interest of card().interests; track interest.id) {
              <span class="kink" [class.valid]="interest.valid" [class.untested]="!interest.valid">
                <a [href]="'/kinks/' + interest.id">{{ interest.name }}
                  @if (interest.starred) { <ion-icon role="presentation" name="star" class="big star"></ion-icon> }
                  @if (interest.matching) { <span role="img" aria-label="In your kink list" title="In your kink list"><ion-icon role="presentation" name="heart" class="big heart"></ion-icon></span> }
                </a>
              </span>
            }
          </div></div>
        }
        <div [innerHTML]="card().termsHtml | terms"></div>
      </blockquote></div>
      @if (card().parent; as parent) { <a class="link--forked-from" [href]="parent.href"><ion-icon role="presentation" name="git-branch"></ion-icon>{{ parent.label }}</a> }
      <div class="link--status-bar">
        @if (card().friendsOnly) { <abbr class="link--friends-only" title="Friends only"><ion-icon role="presentation" name="document-lock"></ion-icon></abbr> }
        <em>{{ card().username }}</em><div class="link--device-in-use"><span>{{ card().clientName }}</span><ion-icon role="presentation" [attr.name]="card().clientIcon"></ion-icon></div>
      </div>
    </div>
    @if (card().response; as response) { <div class="link--response"><strong>{{ response.label }}</strong> {{ response.text }}</div> }
    </div>
  `,
})
export class LinkCardComponent {
  readonly card = input.required<LinkCard>();
  get linkId() {
    return 'link_' + this.card().id;
  }
}
