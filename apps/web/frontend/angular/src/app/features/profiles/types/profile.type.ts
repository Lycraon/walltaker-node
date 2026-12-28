import type { LinkCard } from '../../../shared/types/link-card.type.js';
export interface Person {
  id: string;
  username: string;
  href: string;
}
interface Base {
  kind: string;
  title: string;
  signedIn: boolean;
  csrf: string;
  viewer: Person | null;
  subject: Person | null;
}
export interface Thumbnail {
  id: string;
  href: string;
  thumbnail: string;
}
export interface Segment extends Person {
  description: string;
  thumbnails: Thumbnail[];
}
export interface Interest {
  id: string;
  name: string;
  valid: boolean;
  starred: boolean;
  matching: boolean;
}
export interface ShellModel extends Base {
  kind: 'shell';
  subject: Person;
  documentPath: string;
  own: boolean;
  reportPath: string;
}
export interface InterestsModel extends Base {
  kind: 'interests';
  subject: Person;
  own: boolean;
  interests: Interest[];
}
export interface InterestModel extends Base {
  kind: 'interest';
  kink: { id: string; name: string; title: string; valid: boolean };
  users: Segment[];
}
export interface HistoryModel extends Base {
  kind: 'history';
  subject: Person;
  direction: 'sent' | 'received';
  groups: { name: string; href: string | null; total: number; thumbnails: Thumbnail[] }[];
}
export interface UserProfileModel extends Base {
  kind: 'profile';
  subject: Person;
  own: boolean;
  documentPath: string;
  assumePath: string | null;
  icon: string;
  online: boolean;
  setCount: number;
  stats: { days: [string, number][]; total: number; caused: number };
  lastOnline: { iso: string; ago: string } | null;
  viewing: { href: string; label: string } | null;
  master: (Person & { flair: string }) | null;
  origin: { href: string; name: string; author: { username: string; href: string } } | null;
  detailsHtml: string;
  recent: { total: number; thumbnails: Thumbnail[] };
  kennel: { id: string; ago: string; pet: Segment }[];
  cards: LinkCard[];
  friendPath: string;
  friendLabel: string;
  friendIcon: string;
  owner: { apiKey: string | null; tracker: { label: string; users: string[] }[] | null } | null;
  pledge: {
    path: string;
    year: number;
    failed: boolean;
    failedYear: number;
    failedDay: number;
    special: boolean;
    image: string | null;
    imageHref: string | null;
    mascot: string;
    signedDate: string;
  } | null;
}
export type ProfileModel = ShellModel | InterestsModel | InterestModel | HistoryModel | UserProfileModel;
