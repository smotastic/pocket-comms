import type { NotificationClickWorkerEvent, PushWorkerEvent } from '@smotastic/pocket-push/browser';
import { describe, expect, it, vi } from 'vitest';
import { listenForPushes } from './push-worker.js';

// The push side of the service worker runs here against a stand-in for `self`, with
// `@smotastic/pocket-push`'s handlers.

type Listener =
  | ((event: PushWorkerEvent) => void)
  | ((event: NotificationClickWorkerEvent) => void);

const load = async (
  windows: ReadonlyArray<{
    url: string;
    focus: () => Promise<unknown>;
    navigate: (url: string) => Promise<unknown>;
  }> = [],
) => {
  const listeners = new Map<string, Listener>();
  const self = {
    location: { origin: 'https://comms.test' },
    registration: {
      showNotification: vi.fn(async (_title: string, _options: unknown) => undefined),
    },
    clients: {
      matchAll: vi.fn(async () => windows),
      openWindow: vi.fn(async () => undefined),
    },
    addEventListener: (type: 'push' | 'notificationclick', listener: Listener) => {
      listeners.set(type, listener);
    },
  };
  listenForPushes(self);
  const dispatch = async (
    type: string,
    event: {
      readonly data?: PushWorkerEvent['data'];
      readonly notification?: NotificationClickWorkerEvent['notification'];
    },
  ) => {
    const work: Array<Promise<unknown>> = [];
    listeners.get(type)?.({
      data: event.data,
      notification: event.notification ?? { close: () => undefined },
      waitUntil: (promise) => work.push(promise),
    });
    await Promise.all(work);
  };
  return { self, dispatch };
};

const data = (value: unknown) => ({ json: () => value });

describe("the service worker's pushes", () => {
  it('shows the notification a push carries', async () => {
    const { self, dispatch } = await load();

    await dispatch('push', {
      data: data({
        title: 'kirk needs you',
        body: 'app',
        tag: 'w1:p1',
        url: '/agents/kirk?from=push',
      }),
    });

    expect(self.registration.showNotification).toHaveBeenCalledWith('kirk needs you', {
      body: 'app',
      tag: 'w1:p1',
      renotify: true,
      icon: '/icon-192.png',
      data: { url: '/agents/kirk?from=push' },
    });
  });

  it('shows a notification even for a push it cannot read', async () => {
    const { self, dispatch } = await load();

    await dispatch('push', { data: null });
    await dispatch('push', { data: { json: () => JSON.parse('{ broken') } });
    await dispatch('push', { data: data({ body: 'no title' }) });

    expect(self.registration.showNotification.mock.calls.map(([title]) => title)).toEqual([
      'An agent needs you',
      'An agent needs you',
      'An agent needs you',
    ]);
  });

  const tap = (url: string) => ({ notification: { close: vi.fn(), data: { url } } });

  it('brings an open comms window to the conversation on a tap', async () => {
    const open = {
      url: 'https://comms.test/',
      focus: vi.fn(async () => undefined),
      navigate: vi.fn(async () => undefined),
    };
    const { self, dispatch } = await load([open]);

    await dispatch('notificationclick', tap('/agents/kirk?from=push'));

    expect(open.focus).toHaveBeenCalled();
    expect(open.navigate).toHaveBeenCalledWith('https://comms.test/agents/kirk?from=push');
    expect(self.clients.openWindow).not.toHaveBeenCalled();
  });

  it('opens comms on the conversation when no window is open, or the open one cannot move', async () => {
    const stuck = {
      url: 'https://comms.test/',
      focus: vi.fn(async () => Promise.reject(new Error('not allowed'))),
      navigate: vi.fn(async () => undefined),
    };
    const none = await load();
    const failing = await load([stuck]);

    await none.dispatch('notificationclick', tap('/agents/kirk?from=push'));
    await failing.dispatch('notificationclick', tap('/agents/kirk?from=push'));

    expect(none.self.clients.openWindow).toHaveBeenCalledWith(
      'https://comms.test/agents/kirk?from=push',
    );
    expect(failing.self.clients.openWindow).toHaveBeenCalledWith(
      'https://comms.test/agents/kirk?from=push',
    );
  });
});
