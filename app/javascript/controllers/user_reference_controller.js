import { Controller } from '@hotwired/stimulus';
import { userStatus } from 'modules/user_status';

const MEDALS = [
  { over: 50, colour: 'driftwood' },
  { over: 75, colour: 'tin' },
  { over: 150, colour: 'bronze' },
  { over: 300, colour: 'silver' },
  { over: 500, colour: 'gold' },
  { over: 800, colour: 'platinum' },
  { over: 1000, colour: 'uranium' },
  { over: 1400, colour: 'ruby' },
  { over: 1800, colour: 'jade' },
  { over: 2400, colour: 'regal-purple' },
  { over: 4200, colour: 'green' },
  { over: 6900, colour: 'cum' },
];

export default class UserReferenceController extends Controller {
  static values = { hideOnline: String };
  online = false;
  flair = '';
  setCount = 0;
  isReporter = false;
  isCutie = false;
  isSupporter = false;

  connect() {
    const username = this.element.childNodes[0].textContent;
    this.flairEl = this.element.querySelector('.flair') ?? this.element.ownerDocument.createElement('span');
    this.flairEl.className = 'flair';
    this.element.appendChild(this.flairEl);
    if (username) {
      const request = (this.request = {});
      userStatus(username, this.element.ownerDocument)
        .then((result) => {
          if (this.request !== request) return;
          if (!this.hasHideOnlineValue) {
            this.online = !!result.online;
            this.flair = result.flair;
          }
          this.setCount = result.set_count ?? 0;
          this.isReporter = result.is_reporter ?? false;
          this.isCutie = result.is_cutie ?? false;
          this.isSupporter = result.is_supporter ?? false;
        })
        .catch(() => {
          if (this.request === request) this.online = false;
        })
        .finally(() => {
          if (this.request === request && this.element.isConnected) this.refresh();
        });
    }
  }

  disconnect() {
    this.request = null;
  }

  refresh() {
    if (this.online) {
      this.attachCharm('online');
    } else {
      this.detachCharm('online');
    }
    if (this.isReporter) {
      const reporterCharm = this.element.ownerDocument.createElement('div');
      reporterCharm.className = `text-charm text-charm__reporter`;
      reporterCharm.title = `WTN Official Reporter`;
      const reporterIcon = this.element.ownerDocument.createElement('ion-icon');
      reporterIcon.setAttribute('aria-label', 'WTN Reporter Icon');
      reporterIcon.title = 'User is a Reporter';
      reporterIcon.setAttribute('name', 'earth');
      reporterCharm.append(reporterIcon);
      if (!this.element.querySelector(`.text-charm__reporter`)) {
        this.element.appendChild(reporterCharm);
      }
    }
    this.setMedal();
    this.flairEl.textContent = String(this.flair ?? '');

    if (this.isCutie) {
      const wrapper = this.element.ownerDocument.createElement('sparkly-text');
      wrapper.setAttribute('number-of-sparkles', '5');
      wrapper.setAttribute('style', '--sparkly-text-color: var(--code)');
      this.wrapSelfWith(wrapper);
    }
  }

  wrapSelfWith(el) {
    if (this.element.parentNode) {
      if (this.element.parentNode.tagName === el.tagName) return;
      this.element.parentNode.insertBefore(el, this.element);
      el.appendChild(this.element);
    }
  }

  attachCharm(type) {
    const charm = this.element.ownerDocument.createElement('div');
    charm.className = `text-charm text-charm__${type}`;

    if (this.element.querySelector(`.text-charm__${type}`)) return;

    if (type.includes('medal-')) {
      const colour = type.replace('medal-', '');
      const medal = MEDALS.find((medal) => medal.colour === colour);
      if (medal) {
        charm.className = `text-charm text-charm__medal text-charm__${type}`;
        charm.title = `The ${type.replace('medal-', '')} medal`;
        const icon = this.element.ownerDocument.createElement('ion-icon');
        icon.setAttribute('aria-label', charm.title);
        icon.title = charm.title;
        icon.setAttribute('name', 'trophy-sharp');
        const threshold = this.element.ownerDocument.createElement('small');
        threshold.textContent = String(medal.over);
        charm.append(icon, threshold);
      }
    }

    this.element.appendChild(charm);
  }

  detachCharm(type) {
    const charms = this.element.querySelectorAll(`.text-charm__${type}`);
    if (charms) charms.forEach((charm) => charm.remove());
  }

  setMedal() {
    const currentMedal = MEDALS.reduce((acc, i) => {
      if (this.setCount >= i.over) acc = i;
      return acc;
    }, null);
    MEDALS.forEach((medalType) => {
      this.detachCharm(`medal-${medalType.colour}`);
    });
    if (currentMedal) this.attachCharm(`medal-${currentMedal.colour}`);
  }
}
