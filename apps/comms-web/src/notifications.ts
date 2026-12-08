import { browserDevicePush, type DevicePush } from '@smotastic/pocket-push/browser';
import { createContext } from 'react';

// This device's side of push notifications is `@smotastic/pocket-push`'s (pocket-factory
// ADR 0019); comms only lets tests pass a fake device. The built page registers the service worker
// that shows the pushes (`pocketPwa`, vite.config.ts).

export const DevicePushContext = createContext<DevicePush>(browserDevicePush);
