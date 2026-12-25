import type { InvalidInputError, Lane } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { MissionDto, MissionOutcomeInput, MissionsDto } from '../dto/mission.dto.js';
import type {
  ForgeNotReachableError,
  ForgeUnavailableError,
  IssueNotFoundError,
  MissionNotFoundError,
  MissionRefusedError,
  MissionsStoreError,
  MultiplexerRejectedError,
  MultiplexerUnavailableError,
  NoForgeError,
  PlanetNotFoundError,
} from '../errors.js';
import { makeMissions } from '../use-cases/missions.use-case.js';

// The inbound port of missions (spec 035): sending an issue on a mission, the mission queue, the
// running mission and the mission log. Its layer also runs the loop that follows the missions.

export class MissionsInbound extends Context.Service<
  MissionsInbound,
  {
    /**
     * Sends an issue on a mission; `autopilot` marks one Autopilot sent (spec 038), `model` is the
     * model its agent starts on, one the missions offer (spec 072).
     */
    readonly send: (
      planet: string,
      number: number,
      lane: Lane,
      options?: { readonly autopilot?: boolean; readonly model?: string | undefined },
    ) => Effect.Effect<
      MissionDto,
      | InvalidInputError
      | MissionRefusedError
      | PlanetNotFoundError
      | NoForgeError
      | IssueNotFoundError
      | ForgeNotReachableError
      | ForgeUnavailableError
      | MissionsStoreError
    >;
    readonly list: Effect.Effect<MissionsDto>;
    /** Removes a queued mission; it leaves no trace in the mission log. */
    readonly remove: (id: string) => Effect.Effect<void, MissionNotFoundError | MissionsStoreError>;
    /**
     * Puts the mission queue in the order of `ids`. Refused unless they are exactly the queued
     * missions, such as after one started; of two orders of the same missions the last one wins.
     */
    readonly reorder: (
      ids: ReadonlyArray<string>,
    ) => Effect.Effect<void, MissionRefusedError | MissionsStoreError>;
    /**
     * Sets a queued mission's model (spec 072); an empty one is Default. Refused once the mission
     * started, or for an owner's Deploy waiting in the mission queue.
     */
    readonly changeModel: (
      id: string,
      model: string,
    ) => Effect.Effect<
      MissionDto,
      InvalidInputError | MissionNotFoundError | MissionRefusedError | MissionsStoreError
    >;
    /** Stops the running mission, keeping its branch and worktree. */
    readonly abort: (id: string) => Effect.Effect<void, MissionNotFoundError | MissionsStoreError>;
    /** Starts Claude again with its conversation for a lost mission. */
    readonly resume: (
      id: string,
    ) => Effect.Effect<
      void,
      | MissionNotFoundError
      | MissionsStoreError
      | MultiplexerUnavailableError
      | MultiplexerRejectedError
    >;
    /**
     * The owner's Deploy of a mission that waits for it (spec 036): the planet's waiting missions
     * join the mission queue to release and deploy together. Refused while the planet is no-go,
     * at manual or does not deploy (spec 037).
     */
    readonly deploy: (
      id: string,
    ) => Effect.Effect<void, MissionNotFoundError | MissionRefusedError | MissionsStoreError>;
    /**
     * The owner's Resume of a paused planet (spec 037): its latest failed deploy no longer pauses
     * it, and the bot closes the fix issue. Refused when the planet is not paused.
     */
    readonly resumePlanet: (
      planet: string,
    ) => Effect.Effect<void, MissionRefusedError | MissionsStoreError>;
    /** Marks the mission log seen now. */
    readonly seen: () => Effect.Effect<void, MissionsStoreError>;
    /** The outcome the running mission's agent reports, by the agent's name. */
    readonly outcome: (
      agent: string,
      input: MissionOutcomeInput,
    ) => Effect.Effect<void, MissionNotFoundError | MissionsStoreError | InvalidInputError>;
  }
>()('comms/application/MissionsInbound') {
  static readonly layer = Layer.effect(MissionsInbound, makeMissions);
}
