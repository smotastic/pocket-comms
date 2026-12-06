import { createFileRoute, useRouter } from '@tanstack/react-router';
import { TodoPage } from '../Todos.js';

/** `/todos/<id>`: one to-do and its investigation (spec 051); a notification opens it. */
export const Route = createFileRoute('/todos/$todo')({
  component: function Todo() {
    const { client } = Route.useRouteContext();
    const navigate = Route.useNavigate();
    const { todo } = Route.useParams();
    const router = useRouter();
    return (
      <TodoPage
        key={todo}
        client={client}
        id={todo}
        // Back returns to the screen the to-do was opened from, with its filters; a to-do opened
        // first, such as from a notification, goes to the memory core's To-dos tab.
        onBack={() =>
          router.history.canGoBack()
            ? router.history.back()
            : void navigate({ to: '/memory', search: { tab: 'todos' } })
        }
        onTodo={(other) => void navigate({ to: '/todos/$todo', params: { todo: other } })}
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
