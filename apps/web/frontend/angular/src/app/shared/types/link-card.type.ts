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
  expiredMessage: string;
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
