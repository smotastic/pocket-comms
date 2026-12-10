import {
  seedAllowedApps,
  seedPlanets,
  type PlanetRegistry,
  type Repository,
} from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { PlanetNotFoundError } from '../errors.js';
import { ForgeOutbound } from '../ports/forge.outbound.port.js';
import { PlanetsOutbound } from '../ports/planets.outbound.port.js';
import { RepositoriesOutbound } from '../ports/repositories.outbound.port.js';

// Which repositories below the root are planets (spec 034): the registry decides, and only a
// planet is offered for work. The registry is seeded once, when the server starts without one.

const EMPTY: PlanetRegistry = { planets: [] };

export const makePlanetRegistry = Effect.gen(function* () {
  const planetsOutbound = yield* PlanetsOutbound;
  const repositoriesOutbound = yield* RepositoriesOutbound;
  const forgeOutbound = yield* ForgeOutbound;

  const registry = planetsOutbound.load.pipe(Effect.map(Option.getOrElse(() => EMPTY)));

  /** The repositories below the root that are planets, and the ones that are not. */
  const split = Effect.gen(function* () {
    const all = yield* registry;
    const names = new Set(all.planets.map((planet) => planet.name));
    const repositories = yield* repositoriesOutbound.list;
    return {
      registry: all,
      planets: repositories.filter((repository) => names.has(repository.name)),
      others: repositories.filter((repository) => !names.has(repository.name)),
    };
  });

  /** The registered planets whose folder is below the root; it reads only their folders. */
  const planets = Effect.gen(function* () {
    const all = yield* registry;
    return yield* repositoriesOutbound.named(all.planets.map((planet) => planet.name));
  });

  /** The planet named `name`; only a registered repository below the root is one. */
  const find = Effect.fnUntraced(function* (name: string) {
    const planet = (yield* planets).find((candidate: Repository) => candidate.name === name);
    if (planet === undefined) return yield* new PlanetNotFoundError({ planet: name });
    return planet;
  });

  /**
   * Registers the repositories on the app's Gitea once, when there is no registry yet, except the
   * `excluded` ones (spec 041); and seeds the planets' allowed apps once (spec 037).
   */
  const seed = (excluded: ReadonlySet<string>) =>
    Effect.gen(function* () {
      const existing = yield* planetsOutbound.load;
      if (Option.isSome(existing)) {
        const withApps = seedAllowedApps(existing.value);
        if (withApps !== undefined) {
          yield* planetsOutbound.save(withApps);
          yield* Effect.logInfo('Allowed apps seeded');
        }
        return;
      }
      const repositories = yield* repositoriesOutbound.list;
      const planets = seedPlanets(
        yield* Effect.forEach(repositories, (repository) =>
          repositoriesOutbound.originUrl(repository).pipe(
            Effect.flatMap((origin) =>
              Option.isNone(origin)
                ? Effect.succeed(false)
                : Effect.map(
                    forgeOutbound.repositoryOf(origin.value),
                    (found) => found._tag === 'Found',
                  ),
            ),
            Effect.map((onForge) => ({ name: repository.name, onForge })),
          ),
        ),
        excluded,
      );
      const seeded = seedAllowedApps(planets) ?? planets;
      yield* planetsOutbound.save(seeded);
      yield* Effect.logInfo('Planets seeded').pipe(
        Effect.annotateLogs({ planets: seeded.planets.map((planet) => planet.name).join(', ') }),
      );
    }).pipe(Effect.withSpan('Planets.seed'));

  return { registry, split, planets, find, seed, changes: planetsOutbound.changes };
});
