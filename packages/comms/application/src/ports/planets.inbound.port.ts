import type { AutonomyLevel, InvalidInputError } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { OtherRepositoriesDto, PlanetsDto, PreflightDto } from '../dto/task.dto.js';
import type {
  ForgeNotSupportedError,
  MultiplexerUnavailableError,
  PlanetExistsError,
  PlanetNotFoundError,
  PlanetsStoreError,
  RepositoryNotFoundError,
} from '../errors.js';
import { makePlanets } from '../use-cases/planets.use-case.js';
import { makePreflightWatch } from '../use-cases/preflight-watch.js';

// The inbound port of the planets resource (spec 034): the repositories the owner registered,
// registering and unregistering them.

export class PlanetsInbound extends Context.Service<
  PlanetsInbound,
  {
    readonly list: Effect.Effect<PlanetsDto, MultiplexerUnavailableError>;
    /** The repositories below the root that are not planets; it reads every folder there. */
    readonly others: Effect.Effect<OtherRepositoriesDto>;
    readonly register: (
      name: string,
    ) => Effect.Effect<void, PlanetExistsError | RepositoryNotFoundError | PlanetsStoreError>;
    readonly unregister: (
      name: string,
    ) => Effect.Effect<void, PlanetNotFoundError | PlanetsStoreError>;
    /**
     * The planet's preflight, reused for 60 seconds; a Gitea that cannot be read makes it no-go,
     * never an error.
     */
    readonly preflight: (
      name: string,
      fresh?: boolean,
    ) => Effect.Effect<PreflightDto, PlanetNotFoundError>;
    /**
     * Sets the planet's chosen autonomy level (spec 035); only manual on a forge Pocket Comms does
     * not support (spec 041).
     */
    readonly choose: (
      name: string,
      level: AutonomyLevel,
    ) => Effect.Effect<
      void,
      PlanetNotFoundError | ForgeNotSupportedError | InvalidInputError | PlanetsStoreError
    >;
    /** Sets the apps the planet's releases may deploy (spec 037). */
    readonly allowApps: (
      name: string,
      apps: ReadonlyArray<string>,
    ) => Effect.Effect<void, PlanetNotFoundError | PlanetsStoreError>;
  }
>()('comms/application/PlanetsInbound') {
  /** The planets, and in the layer's scope the background preflight check. */
  static readonly layer = Layer.effect(
    PlanetsInbound,
    Effect.gen(function* () {
      const planets = yield* makePlanets;
      yield* makePreflightWatch(planets.preflight);
      return planets;
    }),
  );
}
