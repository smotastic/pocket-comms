import { browserDevicePush, type DevicePush } from '@smotastic/pocket-push/browser';
import { createContext } from 'react';

// This device's side of push notifications is `@smotastic/pocket-push`'s (pocket-factory
// ADR 0019); comms only starts its service worker and lets tests pass a fake device.

const supported = () =>
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator &&
  typeof window !== 'undefined' &&
  'PushManager' in window &&
  'Notification' in window;

/** Starts the service worker that shows the pushes; only a page that has one can subscribe. */
export const registerServiceWorker = () => {
  if (!supported()) return;
  void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
};

export const DevicePushContext = createContext<DevicePush>(browserDevicePush);
