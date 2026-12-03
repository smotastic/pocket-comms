import { createFileRoute } from '@tanstack/react-router';
import { KIND_NAMES, LogbookPage } from '../LogbookPage.js';
import type { LogbookKindView } from '../comms-client.js';

const isKind = (value: unknown): value is LogbookKindView =>
  typeof value === 'string' && value in KIND_NAMES;

/** `/logbook`: what happened, kept forever, by planet and kind (ADR 0024). */
export const Route = createFileRoute('/logbook')({
  validateSearch: (
    search: Record<string, unknown>,
  ): { readonly planet?: string; readonly kind?: LogbookKindView } => ({
    ...(typeof search['planet'] === 'string' && search['planet'] !== ''
      ? { planet: search['planet'] }
      : {}),
    ...(isKind(search['kind']) ? { kind: search['kind'] } : {}),
  }),
  component: function Logbook() {
    const { client } = Route.useRouteContext();
    const navigate = Route.useNavigate();
    const filter = Route.useSearch();
    return (
      <LogbookPage
        client={client}
        filter={filter}
        onFilter={({ planet, kind }) =>
          void navigate({
            search: {
              ...(planet === undefined ? {} : { planet }),
              ...(kind === undefined ? {} : { kind }),
            },
            replace: true,
          })
        }
        onBack={() => void navigate({ to: '/missions' })}
      />
    );
  },
});
