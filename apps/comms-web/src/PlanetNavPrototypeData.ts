/**
 * PROTOTYPE (issue #181), throwaway: a fake client with many planets, so the variants of
 * `PlanetNavPrototype.tsx` can be judged without a server. `pnpm prototype` uses it.
 */
import { fakeAgent, fakeClient } from './testing.js';

const PLANETS = [
  'pocket-comms',
  'pocket-home',
  'pocket-galaxy',
  'pocket-cloud',
  'pocket-factory',
  'pocket-ci',
  'pocket-buddy',
  'tavern-tales',
];

let pane = 0;
const agent = (planet: string, name: string, title: string, needsYou = false) =>
  fakeAgent({
    ref: name,
    name,
    paneId: `w${++pane}:p1`,
    planet,
    workspace: planet,
    cwd: `/work/${planet}`,
    title,
    needsYou,
    status: needsYou ? 'blocked' : 'working',
    changedAt: Date.now() - pane * 240_000,
  });

const group = (planet: string, agents: ReturnType<typeof agent>[]) => ({
  key: `/work/${planet}/.git`,
  name: planet,
  agents,
});

export const prototypeClient = fakeClient({
  planets: PLANETS.map((name) => ({ name, open: false })),
  overview: {
    needsYou: [
      agent('pocket-comms', 'kirk', 'Prototype easier navigation to planet pages', true),
      agent('pocket-galaxy', 'uhura', 'Add the star map legend', true),
    ],
    groups: [
      group('pocket-comms', [agent('pocket-comms', 'spock', 'Fix the starfield flicker')]),
      group('pocket-home', [
        agent('pocket-home', 'scotty', 'Dark mode for the lights page'),
        agent('pocket-home', 'sulu', 'Bump the kit'),
      ]),
      group('pocket-cloud', [agent('pocket-cloud', 'chekov', 'Rotate the backup logs')]),
    ],
  },
}).client;
