import {
  activitySubject,
  canChangeModel,
  CLAUDE_MODELS,
  conversationFormatOf,
  InvalidInputError,
  modelCommand,
  parseModelChoice,
  promptExcerpt,
  type ModelDefaults,
  type ModelOption,
} from '@pocket-comms/comms-domain';
import { AgentRuntime, type RuntimeModel } from '@smotastic/pocket-agent';
import * as Effect from 'effect/Effect';
import type { ModelSettingsDto } from '../dto/models.dto.js';
import { AgentBusyError, ConversationUnavailableError } from '../errors.js';
import { ModelSettingsOutbound } from '../ports/model-settings.outbound.port.js';
import { MultiplexerOutbound } from '../ports/multiplexer.outbound.port.js';
import { makeRecordActivity } from './activity-log.js';
import { makeLoadAgents } from './agents.js';
import { makeModelChoices } from './model-choices.js';

// The owner's models (spec 048): the defaults of Settings, and changing the model of a running
// agent between two of its turns.

/** A runtime model as the app names it: `provider/id`. */
const idOf = (model: RuntimeModel) => `${model.provider}/${model.id}`;

/** The provider and id of a `provider/id` name; the id may hold more slashes. */
const partsOf = (name: string) => {
  const at = name.indexOf('/');
  return { provider: name.slice(0, at), id: name.slice(at + 1) };
};

export const makeModels = Effect.gen(function* () {
  const modelSettingsOutbound = yield* ModelSettingsOutbound;
  const herdrOutbound = yield* MultiplexerOutbound;
  const runtime = yield* AgentRuntime;
  const { offered } = yield* makeModelChoices;
  const { find } = yield* makeLoadAgents;
  const { record } = yield* makeRecordActivity;

  // The brainstorm's models (spec 048, requirement 14): the model of its settings, which Default
  // goes back to, and the one the owner chose, chosen again at every start.
  const brainstormModels = runtime.models;
  const settingsModel =
    brainstormModels === undefined ? undefined : idOf(yield* brainstormModels.current);

  const chooseBrainstorm = (name: string) =>
    brainstormModels === undefined
      ? Effect.fail(
          new InvalidInputError({
            issues: [{ field: 'brainstorm', message: 'The brainstorm is not set up.' }],
          }),
        )
      : brainstormModels
          .choose(partsOf(name).provider, partsOf(name).id)
          .pipe(
            Effect.mapError(
              (error) =>
                new InvalidInputError({ issues: [{ field: 'brainstorm', message: error.reason }] }),
            ),
          );

  const saved = yield* modelSettingsOutbound.load.pipe(
    Effect.catchTag('ModelSettingsStoreError', () => Effect.succeed<ModelDefaults>({})),
  );
  if (saved.brainstorm !== undefined) {
    yield* chooseBrainstorm(saved.brainstorm).pipe(
      Effect.catchTag('InvalidInputError', (error) =>
        Effect.logWarning('Brainstorm model not chosen').pipe(
          Effect.annotateLogs({
            model: saved.brainstorm,
            reason: error.issues.map((issue) => issue.message).join(' '),
          }),
        ),
      ),
    );
  }

  const brainstormChoices =
    brainstormModels === undefined
      ? Effect.succeed<ReadonlyArray<ModelOption>>([])
      : brainstormModels.available.pipe(
          Effect.map((models) =>
            models.map((model) => ({
              id: idOf(model),
              label: `${model.name} · ${model.provider}`,
            })),
          ),
        );

  // A saved default its kind no longer offers shows as Default, so a save can pass it over.
  const choiceOf = (choices: ReadonlyArray<ModelOption>, saved: string | undefined) => ({
    choices,
    default: choices.some((option) => option.id === saved) ? saved : undefined,
  });

  const settingsOf = Effect.fnUntraced(function* (defaults: ModelDefaults) {
    return {
      claude: choiceOf(CLAUDE_MODELS, defaults.claude),
      pi: choiceOf(yield* offered('pi'), defaults.pi),
      missions: choiceOf(CLAUDE_MODELS, defaults.missions),
      brainstorm: {
        ...choiceOf(yield* brainstormChoices, defaults.brainstorm),
        setUp: brainstormModels !== undefined,
      },
    } satisfies ModelSettingsDto;
  });

  const settings = modelSettingsOutbound.load.pipe(
    Effect.flatMap(settingsOf),
    Effect.withSpan('Models.settings'),
  );

  /**
   * Saves the defaults, each one of the models its kind offers or none. A new brainstorm model is
   * chosen first and kept only when the runtime takes it; Default goes back to its settings' model.
   */
  const saveDefaults = Effect.fn('Models.saveDefaults')(function* (input: ModelDefaults) {
    const pi = yield* offered('pi');
    const before = yield* modelSettingsOutbound.load;
    const defaults: ModelDefaults = {
      claude: yield* Effect.fromResult(parseModelChoice('claude', input.claude, CLAUDE_MODELS)),
      pi: yield* Effect.fromResult(parseModelChoice('pi', input.pi, pi)),
      missions: yield* Effect.fromResult(
        parseModelChoice('missions', input.missions, CLAUDE_MODELS),
      ),
      brainstorm: yield* Effect.fromResult(
        parseModelChoice('brainstorm', input.brainstorm, yield* brainstormChoices),
      ),
    };
    if (defaults.brainstorm !== before.brainstorm) {
      const target = defaults.brainstorm ?? settingsModel;
      if (target !== undefined) yield* chooseBrainstorm(target);
    }
    yield* modelSettingsOutbound.save(defaults);
    return yield* settingsOf(defaults);
  });

  /**
   * Sends `/model <model>` to a Claude or Pi agent between two turns: only while it is idle or
   * done, as a prompt sent while it works would wait as its next message.
   */
  const changeModel = Effect.fn('Models.changeModel')(function* (ref: string, model: string) {
    const { agent, workspace } = yield* find(ref);
    const format = conversationFormatOf(agent);
    if (format === undefined)
      return yield* new ConversationUnavailableError({
        ref,
        reason: `The app changes no model of ${agent.kind ?? 'this'} agents.`,
      });
    if (!canChangeModel(agent.status))
      return yield* new AgentBusyError({
        ref,
        reason: `The agent is ${agent.status}; change its model once it is idle or done.`,
      });
    const chosen = yield* Effect.fromResult(
      parseModelChoice('model', model, yield* offered(format)),
    );
    if (chosen === undefined)
      return yield* new InvalidInputError({
        issues: [{ field: 'model', message: 'Choose a model.' }],
      });
    const command = modelCommand(chosen);
    yield* herdrOutbound.prompt(agent.paneId, command);
    yield* record([
      {
        type: 'prompt',
        excerpt: promptExcerpt(command),
        images: 0,
        agent: activitySubject(agent, workspace),
      },
    ]);
  });

  return { settings, saveDefaults, changeModel };
});
