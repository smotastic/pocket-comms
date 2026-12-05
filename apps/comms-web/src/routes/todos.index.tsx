import { createFileRoute } from '@tanstack/react-router';
import { TodosPage } from '../Todos.js';

/** `/todos`: the open to-dos of the memory core (spec 051). */
export const Route = createFileRoute('/todos/')({
  component: function Todos() {
    const { client } = Route.useRouteContext();
    const navigate = Route.useNavigate();
    return (
      <TodosPage
        client={client}
        onTodo={(id) => void navigate({ to: '/todos/$todo', params: { todo: id } })}
        onBack={() => void navigate({ to: '/' })}
      />
    );
  },
});
