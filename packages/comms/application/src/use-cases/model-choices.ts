import {
  CLAUDE_MODELS,
  parseModelChoice,
  type AgentToStart,
  type ModelDefaults,
  type ModelOption,
} from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import { ModelSettingsOutbound } from '../ports/model-settings.outbound.port.js';
import { PiModelsOutbound } from '../ports/pi-models.outbound.port.js';

// Shared by the use cases that start agents (spec 048): which models an agent kind offers, and the
// model an agent starts on.

export const makeModelChoices = Effect.gen(function* () {
  const modelSettingsOutbound = yield* ModelSettingsOutbound;
  const piModelsOutbound = yield* PiModelsOutbound;

  /** The models an agent of `kind` offers besides Default. */
  const offered = (kind: AgentToStart): Effect.Effect<ReadonlyArray<ModelOption>> =>
    kind === 'claude' ? Effect.succeed(CLAUDE_MODELS) : piModelsOutbound.list;

  // A default that cannot be read never stops a start: the agent starts on its own default.
  const defaults: Effect.Effect<ModelDefaults> = modelSettingsOutbound.load.pipe(
    Effect.catchTag('ModelSettingsStoreError', (error) =>
      Effect.logWarning('Model defaults not read').pipe(
        Effect.annotateLogs({ reason: error.reason }),
        Effect.as({}),
      ),
    ),
  );

  /**
   * The model an agent of `kind` starts on: the owner's choice when offered, else the Settings
   * default of the kind, else none (the agent's own default).
   */
  const startModel = Effect.fn('Models.startModel')(function* (
    kind: AgentToStart,
    chosen: string | undefined,
  ) {
    if (chosen !== undefined && chosen.trim() !== '') {
      return yield* Effect.fromResult(parseModelChoice('model', chosen, yield* offered(kind)));
    }
    const saved = (yield* defaults)[kind];
    if (saved === undefined) return undefined;
    // A default the kind no longer offers, such as a Pi model Pi stopped listing, is left out.
    if ((yield* offered(kind)).some((option) => option.id === saved)) return saved;
    yield* Effect.logWarning('Model default not offered').pipe(
      Effect.annotateLogs({ kind, model: saved }),
    );
    return undefined;
  });

  /** The model a mission's agent starts on: the missions default, or Claude's own. */
  const missionModel = Effect.map(defaults, (saved) => saved.missions);

  return { offered, defaults, startModel, missionModel };
});
