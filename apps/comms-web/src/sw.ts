import {
  handleNotificationClick,
  handlePush,
  type NotificationClickWorkerEvent,
  type PushWorkerEvent,
  type PushWorkerScope,
} from '@smotastic/pocket-push/browser';

// The service worker only shows pushes and opens comms on a tap, with `@smotastic/pocket-push`'s
// handlers (pocket-factory ADR 0019). It caches nothing, so a deploy is never hidden behind an old
// copy. Every push shows a notification: a browser drops the subscription of a worker that
// receives pushes and shows none. The build bundles it on its own into `/sw.js` (vite.config.ts).

interface WaitingEvent {
  waitUntil: (work: Promise<unknown>) => void;
}

/** What the worker uses of its `self`. */
interface CommsWorkerScope extends PushWorkerScope {
  readonly clients: PushWorkerScope['clients'] & { claim: () => Promise<void> };
  addEventListener(type: 'activate', listener: (event: WaitingEvent) => void): void;
  addEventListener(type: 'push', listener: (event: PushWorkerEvent) => void): void;
  addEventListener(
    type: 'notificationclick',
    listener: (event: NotificationClickWorkerEvent) => void,
  ): void;
}

declare const self: CommsWorkerScope;

// The worker's own scope, taken once when it starts.
const worker = self;

/** What shows for a push that cannot be read: comms' own words, opening the overview. */
const FALLBACK = { title: 'An agent needs you', body: '', url: '/', tag: 'comms' };

// Pages that loaded before the worker are taken over, so a tap can move them to its target.
worker.addEventListener('activate', (event) => {
  event.waitUntil(worker.clients.claim());
});

worker.addEventListener('push', (event) =>
  handlePush(worker, event, { icon: '/icon-192.png', fallback: FALLBACK }),
);

worker.addEventListener('notificationclick', (event) => handleNotificationClick(worker, event));
