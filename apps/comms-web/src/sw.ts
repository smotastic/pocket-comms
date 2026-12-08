// The service worker of the web app (pocket-factory ADR 0023): the app shell comes from
// `@smotastic/pocket-pwa`, with the API left to the network; what is the app's own is in
// `offline/rules.ts`. The pushes are shown as before (`push-worker.ts`). The build injects the
// precache list and serves the worker at `/sw.js`, the address of the push-only worker it replaces.
import {
  createFetchHandler,
  startAppShell,
  workerDeps,
  type PrecacheEntry,
} from '@smotastic/pocket-pwa/worker';
import { API, SERVER_PATHS, STORES } from './offline/rules.js';
import { listenForPushes } from './push-worker.js';

declare let self: ServiceWorkerGlobalScope & {
  readonly __WB_MANIFEST: ReadonlyArray<PrecacheEntry | string>;
};

startAppShell(self, {
  precache: self.__WB_MANIFEST,
  serverPaths: SERVER_PATHS,
  stores: Object.values(STORES),
});

const handle = createFetchHandler(self.location.origin, workerDeps(self), { api: API });

self.addEventListener('fetch', (event) => {
  const response = handle(event.request, (work) => event.waitUntil(work));
  if (response !== undefined) event.respondWith(response);
});

listenForPushes(self);
