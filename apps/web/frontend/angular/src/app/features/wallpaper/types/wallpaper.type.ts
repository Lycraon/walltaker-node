import type { LinkCard } from '../../../shared/types/link-card.type.js';
import type { SearchQuery } from 'modules/e621_search_state';
export interface Person {
  username: string;
  href: string;
}
export interface WallpaperModel {
  kind: 'wallpaper';
  title: string;
  id: string;
  csrf: string;
  baseUrl: string;
  own: boolean;
  signedIn: boolean;
  owner: Person | null;
  canSelect: boolean;
  hasFriendship: boolean;
  copyURL: string;
  wizardPage: string;
  card: LinkCard;
  theme: string;
  canShowVideos: boolean;
  blacklistCount: number;
  lastChangedAt: string | null;
  setter: Person | null;
  descriptionHtml: string;
  thumbnail: string | null;
  original: string;
  originalLink: string;
  e621Link: string | null;
  device: 'mobile' | 'desktop';
  e621Guide: string;
  searchSuffix: string;
  sentPostId: string;
  kinks: { id: string; name: string; valid: boolean; starred: boolean }[];
  streams: { target: string; signedStream: string }[];
  viewers: Person[];
  master: Person | null;
  masterFlair: string;
  canManageOwnerOnly: boolean;
  ownerOnly: boolean;
  forkCount: number;
  forks: { href: string; label: string }[];
  notices: { type: 'success' | 'danger'; message: string }[];
}
export interface SearchResults {
  kind: 'wallpaper-search';
  unavailable: boolean;
  theme: string;
  query: SearchQuery;
  page: number;
  totalPages: number;
  posts: {
    id: string;
    thumbnail: string | null;
    width: number | null;
    height: number | null;
    sent: boolean;
  }[];
}
export interface CommentList {
  kind: 'wallpaper-comments';
  error: string;
  draft: string;
  comments: { id: string; username: string; text: string; attachments: { src: string; href: string }[] }[];
}
