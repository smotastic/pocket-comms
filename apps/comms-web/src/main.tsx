import {
  browserUpdateEnvironment,
  createUpdateController,
  healthVersion,
  UpdateContext,
} from '@smotastic/pocket-design/update';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { makeCommsClient } from './comms-client.js';
import { createAppRouter } from './router.js';
import { APP_VERSION } from './version.js';

const queryClient = new QueryClient();
const router = createAppRouter({ client: makeCommsClient(window.location.origin) });

// The installed app follows the server's version by itself (pocket-factory ADR 0017).
const updates = createUpdateController(
  browserUpdateEnvironment({
    version: APP_VERSION,
    serverVersion: () => healthVersion(window.location.origin),
  }),
);
updates.start();

const root = document.getElementById('root');
if (root === null) throw new Error('The page has no #root element.');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <UpdateContext.Provider value={updates}>
        <RouterProvider router={router} />
      </UpdateContext.Provider>
    </QueryClientProvider>
  </StrictMode>,
);
