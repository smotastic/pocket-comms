import {
  handleNotificationClick,
  handlePush,
  type NotificationClickWorkerEvent,
  type PushWorkerEvent,
  type PushWorkerScope,
} from '@smotastic/pocket-push/browser';

// The service worker's push side, with `@smotastic/pocket-push`'s handlers (pocket-factory
// ADR 0019): it shows pushes and opens comms on a tap. Every push shows a notification: a browser
// drops the subscription of a worker that receives pushes and shows none.

/** What the push side uses of the worker's `self`. */
export interface PushListenerScope extends PushWorkerScope {
  addEventListener(type: 'push', listener: (event: PushWorkerEvent) => void): void;
  addEventListener(
    type: 'notificationclick',
    listener: (event: NotificationClickWorkerEvent) => void,
  ): void;
}

/** What shows for a push that cannot be read: comms' own words, opening the overview. */
const FALLBACK = { title: 'An agent needs you', body: '', url: '/', tag: 'comms' };

/** Shows every push as a notification and opens its conversation on a tap. */
export const listenForPushes = (worker: PushListenerScope) => {
  worker.addEventListener('push', (event) =>
    handlePush(worker, event, { icon: '/icon-192.png', fallback: FALLBACK }),
  );
  worker.addEventListener('notificationclick', (event) => handleNotificationClick(worker, event));
};
