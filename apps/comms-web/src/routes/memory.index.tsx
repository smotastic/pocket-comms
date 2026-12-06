import { createFileRoute } from '@tanstack/react-router';
import { isMemoryTab, isTodoFilter, MemoryPage, type MemorySearch } from '../Memory.js';

/** `/memory`: the memory core screen (spec 052), its tab and to-do filters in the address. */
export const Route = createFileRoute('/memory/')({
  validateSearch: (search: Record<string, unknown>): MemorySearch => ({
    ...(isMemoryTab(search['tab']) ? { tab: search['tab'] } : {}),
    ...(isTodoFilter(search['state']) ? { state: search['state'] } : {}),
    ...(typeof search['planet'] === 'string' && search['planet'] !== ''
      ? { planet: search['planet'] }
      : {}),
  }),
  component: function Memory() {
    const { client } = Route.useRouteContext();
    const navigate = Route.useNavigate();
    const search = Route.useSearch();
    return (
      <MemoryPage
        client={client}
        search={search}
        onSearch={({ tab, state, planet }) =>
          void navigate({
            search: {
              ...(tab === undefined ? {} : { tab }),
              ...(state === undefined ? {} : { state }),
              ...(planet === undefined ? {} : { planet }),
            },
            replace: true,
          })
        }
        onTodo={(todo) => void navigate({ to: '/todos/$todo', params: { todo } })}
        onNote={(note) => void navigate({ to: '/memory/notes/$note', params: { note } })}
        onBack={() => void navigate({ to: '/' })}
      />
    );
  },
});
