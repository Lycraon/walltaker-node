import type { LinkCard } from '../../../shared/types/link-card.type.js';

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
