export interface ShellPerson {
  id: string;
  username: string;
  href: string;
}
export interface ShellFlash {
  id: string;
  type: 'success' | 'danger';
  message: string;
}
export interface ShellModel {
  kind: 'shell';
  viewer: ShellPerson | null;
  csrf: string;
  friendRequests: number;
  mascot: { key: string; name: string; perverted: boolean; image: string; cover: string | null; label: string };
  controller: ShellPerson | null;
  banner: {
    id: string;
    valid: boolean;
    pending: boolean;
    controller: ShellPerson | null;
    loggedIn: boolean;
    currentPage: string;
  } | null;
  notifications: { id: string; href: string; text: string; icon: string; createdAt: string; ago: string }[];
  streams: { kind: 'state' | 'chyron' | 'flashes'; signedStream: string }[];
  flashes: ShellFlash[];
  footer: { year: number; hash: string | null; href: string; ago: string | null; admin: boolean; lizard: boolean };
}
