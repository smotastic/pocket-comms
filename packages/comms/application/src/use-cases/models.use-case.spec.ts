import { describe, expect, it } from '@effect/vitest';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { makeMemoryModelChoice } from '@smotastic/pocket-agent/testing';
import type { ModelDefaults } from '@pocket-comms/comms-domain';
import { ModelsInbound } from '../ports/models.inbound.port.js';
import { fakeAgent, fakeLayer, FakeState } from '../testing/fakes.js';

const layer = () => ModelsInbound.layer.pipe(Layer.provideMerge(fakeLayer()));

const terra = { provider: 'openai', id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra' };
const lunaModel = { provider: 'openai', id: 'gpt-6-luna', name: 'GPT-6 Luna' };

/** The server as it starts with a brainstorm runtime on `terra` and these saved defaults. */
const startedWith = (defaults: ModelDefaults) => {
  const models = makeMemoryModelChoice([terra, lunaModel]);
  const arrange = Layer.effectDiscard(
    FakeState.use((state) =>
      Effect.sync(() => {
        state.brainstormModels = models;
        state.modelDefaults = defaults;
      }),
    ),
  );
  return {
    models,
    layer: ModelsInbound.layer.pipe(Layer.provide(arrange), Layer.provideMerge(fakeLayer())),
  };
};

const luna = { id: 'openai/gpt-6-luna', label: 'openai/gpt-6-luna' };

describe('ModelsInbound.settings', () => {
  it.effect('offers the Claude aliases and the Pi models, with the saved defaults', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.piModels = [luna];
      state.modelDefaults = { claude: 'opus' };
      const settings = yield* ModelsInbound.use((inbound) => inbound.settings);
      expect(settings.claude.choices.map((choice) => choice.id)).toEqual([
        'fable',
        'opus',
        'sonnet',
        'haiku',
      ]);
      expect(settings.claude.default).toBe('opus');
      expect(settings.pi).toEqual({ choices: [luna], default: undefined });
      expect(settings.missions.default).toBeUndefined();
    }).pipe(Effect.provide(layer())),
  );
});

describe('ModelsInbound.saveDefaults', () => {
  it.effect('saves offered models and Default', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.piModels = [luna];
      const settings = yield* ModelsInbound.use((inbound) =>
        inbound.saveDefaults({ claude: 'sonnet', pi: luna.id, missions: '' }),
      );
      expect(state.modelDefaults).toEqual({ claude: 'sonnet', pi: luna.id, missions: undefined });
      expect(settings.pi.default).toBe(luna.id);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('refuses a model the kind does not offer and keeps the old defaults', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.modelDefaults = { claude: 'opus' };
      const error = yield* ModelsInbound.use((inbound) =>
        inbound.saveDefaults({ missions: 'gpt-4o' }),
      ).pipe(Effect.flip);
      expect(error._tag).toBe('InvalidInputError');
      expect(state.modelDefaults).toEqual({ claude: 'opus' });
    }).pipe(Effect.provide(layer())),
  );
});

describe('ModelsInbound.changeModel', () => {
  it.effect('sends /model to an idle Claude agent', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.agents = [fakeAgent({ paneId: 'w1:p1', name: 'kirk', status: 'idle' })];
      yield* ModelsInbound.use((inbound) => inbound.changeModel('kirk', 'haiku'));
      expect(state.calls.at(-1)).toEqual({
        method: 'prompt',
        target: 'w1:p1',
        params: '/model haiku',
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('sends a Pi model to a done Pi agent', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.piModels = [luna];
      state.agents = [fakeAgent({ paneId: 'w1:p2', name: 'spock', kind: 'pi', status: 'done' })];
      yield* ModelsInbound.use((inbound) => inbound.changeModel('spock', luna.id));
      expect(state.calls.at(-1)?.params).toBe(`/model ${luna.id}`);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('refuses while the agent works, and sends nothing', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.agents = [fakeAgent({ paneId: 'w1:p1', name: 'kirk', status: 'working' })];
      const error = yield* ModelsInbound.use((inbound) =>
        inbound.changeModel('kirk', 'haiku'),
      ).pipe(Effect.flip);
      expect(error._tag).toBe('AgentBusyError');
      expect(state.calls.filter((call) => call.method === 'prompt')).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('refuses a model the agent kind does not offer', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.agents = [fakeAgent({ paneId: 'w1:p1', name: 'kirk', status: 'idle' })];
      const error = yield* ModelsInbound.use((inbound) =>
        inbound.changeModel('kirk', 'openai/gpt-6-luna'),
      ).pipe(Effect.flip);
      expect(error._tag).toBe('InvalidInputError');
    }).pipe(Effect.provide(layer())),
  );

  it.effect('refuses an agent the app shows only as a screen', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.agents = [fakeAgent({ paneId: 'w1:p3', name: 'bones', kind: 'codex' })];
      const error = yield* ModelsInbound.use((inbound) =>
        inbound.changeModel('bones', 'opus'),
      ).pipe(Effect.flip);
      expect(error._tag).toBe('ConversationUnavailableError');
    }).pipe(Effect.provide(layer())),
  );
});

describe('the brainstorm model (spec 048, requirement 14)', () => {
  it.effect("offers the runtime's models and the saved default", () => {
    const { layer: started } = startedWith({});
    return Effect.gen(function* () {
      const settings = yield* ModelsInbound.use((inbound) => inbound.settings);
      expect(settings.brainstorm).toEqual({
        choices: [
          { id: 'openai/gpt-6.1-terra', label: 'GPT-6.1 Terra · openai' },
          { id: 'openai/gpt-6-luna', label: 'GPT-6 Luna · openai' },
        ],
        default: undefined,
        setUp: true,
      });
    }).pipe(Effect.provide(started));
  });

  it.effect('chooses the saved brainstorm model when the server starts', () => {
    const { models, layer: started } = startedWith({ brainstorm: 'openai/gpt-6-luna' });
    return Effect.gen(function* () {
      yield* ModelsInbound.use((inbound) => inbound.settings);
      expect(yield* models.current).toEqual(lunaModel);
    }).pipe(Effect.provide(started));
  });

  it.effect(
    'chooses a new brainstorm model on save, and its settings model again on Default',
    () => {
      const { models, layer: started } = startedWith({});
      return Effect.gen(function* () {
        const state = yield* FakeState;
        yield* ModelsInbound.use((inbound) =>
          inbound.saveDefaults({ brainstorm: 'openai/gpt-6-luna' }),
        );
        expect(yield* models.current).toEqual(lunaModel);
        expect(state.modelDefaults.brainstorm).toBe('openai/gpt-6-luna');

        yield* ModelsInbound.use((inbound) => inbound.saveDefaults({ brainstorm: '' }));
        expect(yield* models.current).toEqual(terra);
        expect(state.modelDefaults.brainstorm).toBeUndefined();
      }).pipe(Effect.provide(started));
    },
  );

  it.effect('shows a saved model that is no longer offered as Default, so a save passes it', () => {
    const { layer: started } = startedWith({ brainstorm: 'openai/gone', pi: 'openai/gone' });
    return Effect.gen(function* () {
      const state = yield* FakeState;
      const settings = yield* ModelsInbound.use((inbound) => inbound.settings);
      expect(settings.brainstorm.default).toBeUndefined();
      expect(settings.pi.default).toBeUndefined();

      yield* ModelsInbound.use((inbound) =>
        inbound.saveDefaults({ claude: 'opus', brainstorm: settings.brainstorm.default }),
      );
      expect(state.modelDefaults).toMatchObject({ claude: 'opus', brainstorm: undefined });
    }).pipe(Effect.provide(started));
  });

  it.effect('keeps nothing the runtime refuses', () => {
    const { models, layer: started } = startedWith({});
    return Effect.gen(function* () {
      const state = yield* FakeState;
      const error = yield* ModelsInbound.use((inbound) =>
        inbound.saveDefaults({ brainstorm: 'openai/gone' }),
      ).pipe(Effect.flip);
      expect(error._tag).toBe('InvalidInputError');
      expect(yield* models.current).toEqual(terra);
      expect(state.modelDefaults).toEqual({});
    }).pipe(Effect.provide(started));
  });

  it.effect('offers no brainstorm model while the brainstorm is not set up', () =>
    Effect.gen(function* () {
      const settings = yield* ModelsInbound.use((inbound) => inbound.settings);
      expect(settings.brainstorm).toEqual({ choices: [], default: undefined, setUp: false });
    }).pipe(Effect.provide(layer())),
  );
});
