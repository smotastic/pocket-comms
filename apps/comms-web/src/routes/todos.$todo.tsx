import { createFileRoute } from '@tanstack/react-router';
import { TodoPage } from '../Todos.js';

/** `/todos/<id>`: one to-do and its investigation (spec 051); a notification opens it. */
export const Route = createFileRoute('/todos/$todo')({
  component: function Todo() {
    const { client } = Route.useRouteContext();
    const navigate = Route.useNavigate();
    const { todo } = Route.useParams();
    return (
      <TodoPage
        key={todo}
        client={client}
        id={todo}
        onBack={() => void navigate({ to: '/todos' })}
        onAgent={(agent, note) =>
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
