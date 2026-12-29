import { DestroyRef, Injectable, InjectionToken, inject } from '@angular/core';
import { createConsumer, type Consumer, type Subscription } from '@rails/actioncable';

export const STANDALONE_ANGULAR = new InjectionToken<boolean>('Standalone Angular page', {
  providedIn: 'root',
  factory: () => false,
});
export interface StreamUpdate {
  action: string;
  target: string;
  content: DocumentFragment;
}

// The existing authenticated Cable protocol and signed subscriptions work
// independently of Turbo. Stream markup is inspected in an inert template;
// Angular renders projected data, never the incoming HTML.
export function streamUpdates(message: unknown): StreamUpdate[] {
  if (typeof message !== 'string' || message.length > 2 * 1024 * 1024) return [];
  const parsed = document.createElement('template');
  parsed.innerHTML = message;
  return [...parsed.content.querySelectorAll('turbo-stream')].map((stream) => ({
    action: stream.getAttribute('action') || '',
    target: stream.getAttribute('target') || stream.getAttribute('targets')?.replace(/^#/, '') || '',
    content: stream.querySelector('template')?.content || document.createDocumentFragment(),
  }));
}
type Listener = { received: (updates: StreamUpdate[]) => void; reconnect: () => void };
@Injectable({ providedIn: 'root' })
export class RealtimeService {
  private consumer?: Consumer;
  private presence?: Subscription;
  private presenceReady = false;
  private viewing: { id: string } | null = null;
  private readonly feeds = new Map<string, { listeners: Set<Listener>; subscription: Subscription }>();
  constructor() {
    const hide = () => this.consumer?.disconnect();
    const show = (event: PageTransitionEvent) => {
      if (event.persisted) this.consumer?.connect();
    };
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
      this.feeds.forEach((feed) => feed.subscription.unsubscribe());
      this.feeds.clear();
      this.presence?.unsubscribe();
      this.consumer?.disconnect();
    });
  }
  private connection() {
    return (this.consumer ||= createConsumer('/cable'));
  }
  trackPresence() {
    this.presence ||= this.connection().subscriptions.create('WebPresenceChannel', {
      connected: () => {
        this.presenceReady = true;
        if (this.viewing) this.presence?.perform('view_link', { link_id: this.viewing.id });
      },
      disconnected: () => {
        this.presenceReady = false;
      },
    });
  }
  viewLink(id: string) {
    this.trackPresence();
    const viewing = { id };
    this.viewing = viewing;
    if (this.presenceReady) this.presence?.perform('view_link', { link_id: id });
    return () => {
      if (this.viewing !== viewing) return;
      this.viewing = null;
      if (this.presenceReady) this.presence?.perform('leave_link');
    };
  }
  subscribe(signedStream: string, received: Listener['received'], reconnect: () => void = () => {}) {
    let feed = this.feeds.get(signedStream);
    if (!feed) {
      const listeners = new Set<Listener>();
      let connected = false;
      const subscription = this.connection().subscriptions.create(
        { channel: 'Turbo::StreamsChannel', signed_stream_name: signedStream },
        {
          connected: () => {
            if (connected) listeners.forEach((l) => l.reconnect());
            connected = true;
          },
          rejected: () => listeners.forEach((l) => l.reconnect()),
          received: (message: unknown) => {
            const updates = streamUpdates(message);
            if (updates.length) listeners.forEach((l) => l.received(updates));
          },
        },
      );
      feed = { listeners, subscription };
      this.feeds.set(signedStream, feed);
    }
    const listener = { received, reconnect };
    feed.listeners.add(listener);
    return () => {
      feed.listeners.delete(listener);
      if (!feed.listeners.size) {
        feed.subscription.unsubscribe();
        this.feeds.delete(signedStream);
      }
    };
  }
}
