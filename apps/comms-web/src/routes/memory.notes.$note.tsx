import { createFileRoute, useRouter } from '@tanstack/react-router';
import { NoteScreen } from '../Memory.js';

/** `/memory/notes/<id>`: one note of the memory core (spec 052). */
export const Route = createFileRoute('/memory/notes/$note')({
  component: function Note() {
    const { client } = Route.useRouteContext();
    const navigate = Route.useNavigate();
    const { note } = Route.useParams();
    const router = useRouter();
    return (
      <NoteScreen
        key={note}
        client={client}
        id={note}
        // Back returns to where the note was opened, such as Changes or another note.
        onBack={() =>
          router.history.canGoBack()
            ? router.history.back()
            : void navigate({ to: '/memory', search: { tab: 'notes' } })
        }
      />
    );
  },
});
