import { createFileRoute, redirect } from '@tanstack/react-router';

/** `/todos` was the list of open to-dos; the memory core screen's To-dos tab shows them (spec 052). */
export const Route = createFileRoute('/todos/')({
  beforeLoad: () => {
    throw redirect({ to: '/memory', search: { tab: 'todos' }, replace: true });
  },
});
