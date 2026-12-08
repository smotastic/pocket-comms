// The app's own settings of its installable web app (pocket-factory ADR 0023); the package
// `@smotastic/pocket-pwa` does the rest. Shared by the service worker and the page, so it uses only
// what both have.
import type { ApiData } from '@smotastic/pocket-pwa/worker';

/** The stores of Cache Storage: none, comms keeps no answers. */
export const STORES = {} as const;

/** The API answers are only good live: what the agents do now. They are never kept. */
export const API: ApiData = 'network-only';

/** The server's own paths: a navigation to them is not an address of the app. */
export const SERVER_PATHS = /^\/(api|docs|health|login)(\/|$)/;
