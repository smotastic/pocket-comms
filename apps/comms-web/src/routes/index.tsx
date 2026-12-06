import { createFileRoute } from '@tanstack/react-router';
import { Overview } from '../Overview.js';

/** `/` lists every live agent. */
export const Route = createFileRoute('/')({
  component: function AgentsOverview() {
    const { client } = Route.useRouteContext();
    const navigate = Route.useNavigate();
    return (
      <Overview
        client={client}
        onPlanet={(planet, notice) =>
          void navigate({
            to: '/planets/$planet',
            params: { planet },
            state: (previous) => ({ ...previous, notice }),
          })
        }
        onSettings={() => void navigate({ to: '/settings' })}
        onMissions={() => void navigate({ to: '/missions' })}
        onTodo={(todo) => void navigate({ to: '/todos/$todo', params: { todo } })}
        onMemory={() => void navigate({ to: '/memory' })}
        onStarted={(agent, note) =>
          void navigate({
            to: '/agents/$agent',
            params: { agent },
            state: (previous) => ({ ...previous, note }),
          })
        }
      />
    );
  },
});
