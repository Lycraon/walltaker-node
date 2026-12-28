declare module '@rails/actioncable' {
  export interface Subscription {
    unsubscribe(): void;
    perform(action: string, data?: Record<string, unknown>): boolean;
  }
  export interface Consumer {
    connect(): void;
    disconnect(): void;
    subscriptions: {
      create(
        channel: string | Record<string, string>,
        callbacks: {
          connected?: () => void;
          disconnected?: () => void;
          rejected?: () => void;
          received?: (message: unknown) => void;
        },
      ): Subscription;
    };
  }
  export function createConsumer(url?: string): Consumer;
}
