import { createFileRoute, redirect } from '@tanstack/react-router';
import { PlanetsPagePrototype } from '../PlanetNavPrototype.js';

/**
 * `/planets` was the list of planets; the overview lists them now (spec 008).
 * PROTOTYPE (issue #181): with `?variant=E` it shows the prototype's Planets page.
 */
export const Route = createFileRoute('/planets/')({
  beforeLoad: ({ location }) => {
    if (new URLSearchParams(location.searchStr).get('variant') === 'E') return;
    throw redirect({ to: '/', replace: true });
  },
  component: function Planets() {
    const { client } = Route.useRouteContext();
    return <PlanetsPagePrototype client={client} />;
  },
});
