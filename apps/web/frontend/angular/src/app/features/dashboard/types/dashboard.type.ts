export interface Person {
  username: string;
  href: string;
}
export interface Client {
  name: string;
  href: string;
  platform: string;
  deprecated: boolean;
  section: 'clients' | 'companion_apps';
}
export interface Pledge {
  path: string;
  signed: boolean;
  year: number;
  failed: boolean;
  failedYear: number;
  failedDay: number;
  signedDate: string;
  mascot: string;
  thumbnail: string | null;
}
export interface DashboardModel {
  kind: 'dashboard';
  title: string;
  signedIn: boolean;
  viewer: Person | null;
  csrf: string;
  clients: Client[];
  assets: { explainer: string; mascot: string };
  streams: { target: string; signedStream: string }[];
  notices: { type: 'success' | 'danger'; message: string }[];
  pledge: Pledge | null;
  widgets: {
    recent: { id: string; href: string; thumbnail: string; alt: string }[];
    viewers: Person[];
    online: number;
    total: number;
    yourTotal: number;
    days: [string, number][];
    today: (Person & { total: number })[];
    newestUser: Person | null;
    leaderboard: (Person & { total: number })[];
    scoop: {
      id: string;
      author: Person;
      details: string;
      createdAgo: string;
      updatedAgo: string;
      shown: boolean;
      own: boolean;
    } | null;
  } | null;
}
