import { createFileRoute } from '@tanstack/react-router';
import { MissionControl } from '../MissionControl.js';

/** The mission whose Details sheet is open (spec 069). */
export interface MissionsSearch {
  readonly mission?: string;
}

/**
 * `/missions`: Mission Control, the running mission, the mission queue and the mission log;
 * `?mission=<id>` opens that mission's Details sheet (spec 069).
 */
export const Route = createFileRoute('/missions')({
  validateSearch: (search: Record<string, unknown>): MissionsSearch =>
    typeof search['mission'] === 'string' && search['mission'] !== ''
      ? { mission: search['mission'] }
      : {},
  component: function Missions() {
    const { client } = Route.useRouteContext();
    const navigate = Route.useNavigate();
    const { mission } = Route.useSearch();
    return (
      <MissionControl
        client={client}
        onBack={() => void navigate({ to: '/' })}
        openId={mission}
        // Opening adds a history entry, so Back closes the sheet; closing replaces it.
        onOpen={(id) =>
          void navigate(
            id === undefined ? { search: {}, replace: true } : { search: { mission: id } },
          )
        }
      />
    );
  },
});
