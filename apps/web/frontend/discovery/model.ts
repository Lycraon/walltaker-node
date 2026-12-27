export interface LinkCard {
  id: string;
  href: string;
  username: string;
  signedStream: string;
  thumbnail: string | null;
  online: boolean;
  connected: boolean;
  status: string;
  neverExpires: boolean;
  expired: boolean;
  expires: string;
  expiryDistance: string;
  theme: string;
  minScore: number;
  abilities: { name: string; icon: string; mascot: string | null }[];
  blacklist: string[];
  termsHtml: string;
  friendsOnly: boolean;
  interests: { id: string; name: string; valid: boolean; starred: boolean; matching: boolean }[];
  parent: { href: string; label: string } | null;
  feedNumber: string;
  clientName: string;
  clientIcon: string;
  response: { label: string; text: string } | null;
}

export interface InterestGroup {
  id: string;
  name: string;
  cards: LinkCard[];
  total: number;
  users: number;
}

export interface DiscoveryModel {
  kind: 'search' | 'browse' | 'interests' | 'interest';
  title: string;
  signedIn: boolean;
  query: string;
  onlyOnline: boolean;
  mine: boolean;
  searched: boolean;
  page: number;
  total: number;
  hasNext: boolean;
  cards: LinkCard[];
  newUserCards: LinkCard[];
  groups: InterestGroup[];
}
