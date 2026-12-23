import { describe, expect, it } from '@effect/vitest';
import { InvalidInputError, type Agent, type ConversationEntry } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import { TestClock } from 'effect/testing';
import {
  AgentNotFoundError,
  MultiplexerRejectedError,
  MultiplexerUnavailableError,
} from '../errors.js';
import { AgentsInbound } from '../ports/agents.inbound.port.js';
import {
  activityIn,
  FAKE_IMAGES_FOLDER,
  fakeAgent,
  fakeLayer,
  FakeState,
} from '../testing/fakes.js';

const layer = () => AgentsInbound.layer.pipe(Layer.provideMerge(fakeLayer()));

const withKirk = Effect.gen(function* () {
  const state = yield* FakeState;
  state.agents = [fakeAgent({ paneId: 'w1:p1', name: 'kirk', status: 'blocked' })];
  return state;
});

describe('AgentsInbound.screen', () => {
  it.effect("reads the agent's visible screen by its pane", () =>
    Effect.gen(function* () {
      const state = yield* withKirk;
      state.screens.set('w1:p1', '\u001b[1mAllow?\u001b[0m');

      const screen = yield* AgentsInbound.use((inbound) => inbound.screen('kirk'));

      expect(screen).toBe('\u001b[1mAllow?\u001b[0m');
    }).pipe(Effect.provide(layer())),
  );
});

describe('AgentsInbound.prompt', () => {
  it.effect('sends the trimmed text to the agent', () =>
    Effect.gen(function* () {
      const state = yield* withKirk;

      yield* AgentsInbound.use((inbound) => inbound.prompt('kirk', '  hello\n'));

      expect(state.calls.at(-1)).toEqual({ method: 'prompt', target: 'w1:p1', params: 'hello' });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('sends the paths of the attached images after the text', () =>
    Effect.gen(function* () {
      const state = yield* withKirk;
      const bytes = new Uint8Array([0xff, 0xd8, 0xff]);
      state.images.set('a'.repeat(26), { kind: 'jpeg', bytes, savedAt: 0 });
      state.images.set('b'.repeat(26), { kind: 'png', bytes, savedAt: 0 });

      yield* AgentsInbound.use((inbound) =>
        inbound.prompt('kirk', ' Why? ', ['a'.repeat(26), 'b'.repeat(26)]),
      );

      expect(state.calls.at(-1)?.params).toBe(
        `Why?\n\n${FAKE_IMAGES_FOLDER}/${'a'.repeat(26)}.jpg\n${FAKE_IMAGES_FOLDER}/${'b'.repeat(26)}.png`,
      );
    }).pipe(Effect.provide(layer())),
  );

  it.effect('sends only the paths when there is no text', () =>
    Effect.gen(function* () {
      const state = yield* withKirk;
      state.images.set('a'.repeat(26), { kind: 'jpeg', bytes: new Uint8Array(), savedAt: 0 });

      yield* AgentsInbound.use((inbound) => inbound.prompt('kirk', '', ['a'.repeat(26)]));

      expect(state.calls.at(-1)?.params).toBe(`${FAKE_IMAGES_FOLDER}/${'a'.repeat(26)}.jpg`);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('sends nothing when an image is unknown', () =>
    Effect.gen(function* () {
      const state = yield* withKirk;

      const error = yield* AgentsInbound.use((inbound) =>
        inbound.prompt('kirk', 'hi', ['c'.repeat(26)]),
      ).pipe(Effect.flip);

      expect(error).toEqual(
        new InvalidInputError({
          issues: [{ field: 'imageIds', message: `${'c'.repeat(26)} is not an attached image.` }],
        }),
      );
      expect(state.calls.some((call) => call.method === 'prompt')).toBe(false);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('sends nothing for a blank text', () =>
    Effect.gen(function* () {
      const state = yield* withKirk;

      const error = yield* AgentsInbound.use((inbound) => inbound.prompt('kirk', ' ')).pipe(
        Effect.flip,
      );

      expect(error).toBeInstanceOf(InvalidInputError);
      expect(state.calls.some((call) => call.method === 'prompt')).toBe(false);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('reports an unknown agent as not found', () =>
    Effect.gen(function* () {
      yield* withKirk;

      const error = yield* AgentsInbound.use((inbound) => inbound.prompt('nobody', 'hi')).pipe(
        Effect.flip,
      );

      expect(error).toEqual(new AgentNotFoundError({ ref: 'nobody' }));
    }).pipe(Effect.provide(layer())),
  );

  it.effect('passes on a refusal of Herdr', () =>
    Effect.gen(function* () {
      const state = yield* withKirk;
      state.rejects.set('w1:p1', 'agent_not_ready');

      const error = yield* AgentsInbound.use((inbound) => inbound.prompt('kirk', 'hi')).pipe(
        Effect.flip,
      );

      expect(error).toBeInstanceOf(MultiplexerRejectedError);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('says a prompt Herdr did not answer may have arrived', () =>
    Effect.gen(function* () {
      const state = yield* withKirk;
      state.unanswered.add('w1:p1');

      const error = yield* AgentsInbound.use((inbound) => inbound.prompt('kirk', 'hi')).pipe(
        Effect.flip,
      );

      expect(error).toEqual(
        new MultiplexerUnavailableError({
          reason:
            'The prompt may have arrived: Herdr did not answer in time. Read the conversation before you send it again.',
        }),
      );
      expect(activityIn(state)).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );
});

describe('AgentsInbound.sendKeys', () => {
  it.effect('sends the keys in order', () =>
    Effect.gen(function* () {
      const state = yield* withKirk;

      yield* AgentsInbound.use((inbound) => inbound.sendKeys('kirk', ['down', 'enter']));

      expect(state.calls.at(-1)).toEqual({
        method: 'sendKeys',
        target: 'w1:p1',
        params: ['down', 'enter'],
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('sends nothing when one key is not allowed', () =>
    Effect.gen(function* () {
      const state = yield* withKirk;

      const error = yield* AgentsInbound.use((inbound) =>
        inbound.sendKeys('kirk', ['enter', 'ctrl+d']),
      ).pipe(Effect.flip);

      expect(error).toBeInstanceOf(InvalidInputError);
      expect(state.calls.some((call) => call.method === 'sendKeys')).toBe(false);
    }).pipe(Effect.provide(layer())),
  );
});

describe('AgentsInbound.type', () => {
  it.effect('types the text into the pane without submitting it', () =>
    Effect.gen(function* () {
      const state = yield* withKirk;

      yield* AgentsInbound.use((inbound) => inbound.type('kirk', ' Use SQLite\ninstead '));

      expect(state.calls.at(-1)).toEqual({
        method: 'typeText',
        target: 'w1:p1',
        params: 'Use SQLite instead',
      });
      expect(
        state.calls.some((call) => call.method === 'prompt' || call.method === 'sendKeys'),
      ).toBe(false);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('fails for an unknown agent and types nothing', () =>
    Effect.gen(function* () {
      const state = yield* withKirk;

      const error = yield* AgentsInbound.use((inbound) => inbound.type('spock', 'hi')).pipe(
        Effect.flip,
      );

      expect(error).toBeInstanceOf(AgentNotFoundError);
      expect(state.calls.some((call) => call.method === 'typeText')).toBe(false);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('types nothing when the text is blank', () =>
    Effect.gen(function* () {
      const state = yield* withKirk;

      const error = yield* AgentsInbound.use((inbound) => inbound.type('kirk', ' \n ')).pipe(
        Effect.flip,
      );

      expect(error).toBeInstanceOf(InvalidInputError);
      expect(state.calls.some((call) => call.method === 'typeText')).toBe(false);
    }).pipe(Effect.provide(layer())),
  );
});

describe('AgentsInbound input in the activity timeline', () => {
  it.effect('records a prompt Herdr took with its excerpt and images', () =>
    Effect.gen(function* () {
      const state = yield* withKirk;
      const bytes = new Uint8Array([0xff, 0xd8, 0xff]);
      state.images.set('a'.repeat(26), { kind: 'jpeg', bytes, savedAt: 0 });

      yield* AgentsInbound.use((inbound) =>
        inbound.prompt('kirk', '\nFix the failing test\nand run it', ['a'.repeat(26)]),
      );

      expect(activityIn(state)).toEqual([
        {
          id: expect.any(String),
          at: expect.any(Number),
          type: 'prompt',
          excerpt: 'Fix the failing test',
          images: 1,
          agent: {
            paneId: 'w1:p1',
            ref: 'kirk',
            name: 'kirk',
            workspace: 'app',
            planet: 'app',
            worktree: undefined,
          },
        },
      ]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('records keys Herdr took', () =>
    Effect.gen(function* () {
      const state = yield* withKirk;

      yield* AgentsInbound.use((inbound) => inbound.sendKeys('kirk', ['2', 'enter']));

      expect(activityIn(state)).toMatchObject([{ type: 'keys', keys: ['2', 'enter'] }]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('records typed text with its excerpt', () =>
    Effect.gen(function* () {
      const state = yield* withKirk;

      yield* AgentsInbound.use((inbound) => inbound.type('kirk', 'Use SQLite instead'));

      expect(activityIn(state)).toMatchObject([{ type: 'typed', excerpt: 'Use SQLite instead' }]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('records nothing when Herdr refuses the input', () =>
    Effect.gen(function* () {
      const state = yield* withKirk;
      state.rejects.set('w1:p1', 'pane_not_found');

      yield* AgentsInbound.use((inbound) => inbound.prompt('kirk', 'hello')).pipe(Effect.ignore);
      yield* AgentsInbound.use((inbound) => inbound.sendKeys('kirk', ['enter'])).pipe(
        Effect.ignore,
      );

      expect(activityIn(state)).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );
});

describe('AgentsInbound.answer', () => {
  const asks = {
    type: 'tool',
    id: 'toolu-q',
    at: 1,
    verb: 'Used',
    target: 'AskUserQuestion',
    questions: [
      {
        header: 'Color',
        text: 'Pick a color?',
        options: [{ label: 'Red' }, { label: 'Green' }, { label: 'Blue' }, { label: 'Yellow' }],
        multiple: false,
      },
      {
        header: 'Pets',
        text: 'Which pets?',
        options: [{ label: 'Cat' }, { label: 'Dog' }, { label: 'Fish' }],
        multiple: true,
      },
    ],
    outcome: 'pending',
  } satisfies ConversationEntry;
  const dialog = [
    '←  ☐ Color  ☐ Pets  ✔ Submit  →',
    'Pick a color?',
    '❯ 1. Red',
    'Enter to select · Tab/Arrow keys to navigate · Esc to cancel',
  ].join('\n');

  const waiting = (
    agent: Partial<Agent> = {},
    entries: Array<ConversationEntry> = [asks],
    screen = dialog,
  ) =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.agents = [
        fakeAgent({ paneId: 'w1:p1', name: 'kirk', status: 'blocked', session: 's1', ...agent }),
      ];
      state.conversations.set('s1', { entries, modifiedAt: 1 });
      state.screens.set('w1:p1', screen);
      return state;
    });

  const answer = (
    answers: ReadonlyArray<ReadonlyArray<number>>,
    call = 'toolu-q',
    texts: ReadonlyArray<string> = [],
  ) => AgentsInbound.use((inbound) => inbound.answer('kirk', call, answers, texts));

  // An input waits for the screen to show it, so the clock moves on until the keys are pressed.
  const settled = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(effect);
      yield* TestClock.adjust('1 minute');
      return yield* Fiber.join(fiber);
    });

  const pressed = (state: FakeState['Service']) =>
    state.calls.filter((call) => call.method === 'sendKeys');
  const keysOf = (state: FakeState['Service']) => pressed(state).map((call) => call.params);

  it.effect('presses the keys that answer and submit the dialog, and records the answer', () =>
    Effect.gen(function* () {
      const state = yield* waiting();

      yield* settled(answer([[3], [0, 2]]));

      expect(keysOf(state)).toEqual([['4'], ['1'], ['3'], ['right'], ['1']]);
      expect(activityIn(state)).toMatchObject([{ type: 'answered', excerpt: 'Yellow; Cat, Fish' }]);
    }).pipe(Effect.provide(layer())),
  );

  // Claude drops keys that reach it as one input, so the next key waits for the screen to show
  // the one before it.
  it.effect('presses each key only once the screen shows the one before it', () =>
    Effect.gen(function* () {
      const state = yield* waiting();
      state.frozenScreens.add('w1:p1');

      const fiber = yield* answer([[3], [0, 2]]).pipe(Effect.forkChild);
      yield* TestClock.adjust('1 second');
      expect(keysOf(state)).toEqual([['4']]);

      state.frozenScreens.clear();
      state.screens.set('w1:p1', `${dialog}\nmoved on`);
      yield* TestClock.adjust('50 millis');
      expect(keysOf(state)).toEqual([['4'], ['1']]);

      yield* TestClock.adjust('1 second');
      yield* Fiber.join(fiber);
      expect(keysOf(state)).toEqual([['4'], ['1'], ['3'], ['right'], ['1']]);
    }).pipe(Effect.provide(layer())),
  );

  // Something else may change the screen at once, such as a status line, so a pause always stays.
  it.effect('leaves a pause after a key even when the screen changes at once', () =>
    Effect.gen(function* () {
      const state = yield* waiting();

      const fiber = yield* answer([[3], [0, 2]]).pipe(Effect.forkChild);
      yield* TestClock.adjust('49 millis');
      expect(keysOf(state)).toEqual([['4']]);

      yield* TestClock.adjust('1 second');
      yield* Fiber.join(fiber);
      expect(keysOf(state)).toHaveLength(5);
    }).pipe(Effect.provide(layer())),
  );

  // A failed read is not a failed key: the dialog would stay half answered.
  it.effect('goes on when the screen cannot be read after a key', () =>
    Effect.gen(function* () {
      const state = yield* waiting();
      state.screenReadsFailAfterInput = true;

      yield* settled(answer([[3], [0, 2]]));

      expect(keysOf(state)).toEqual([['4'], ['1'], ['3'], ['right'], ['1']]);
      expect(activityIn(state)).toMatchObject([{ type: 'answered' }]);
    }).pipe(Effect.provide(layer())),
  );

  // A key may change nothing, such as the digit of the row the dialog already marks.
  it.effect('goes on after two seconds when a key leaves the screen as it is', () =>
    Effect.gen(function* () {
      const state = yield* waiting();
      state.frozenScreens.add('w1:p1');

      const fiber = yield* answer([[3], [0, 2]]).pipe(Effect.forkChild);
      yield* TestClock.adjust('1900 millis');
      expect(keysOf(state)).toEqual([['4']]);
      yield* TestClock.adjust('100 millis');
      expect(keysOf(state)).toEqual([['4'], ['1']]);

      yield* TestClock.adjust('8 seconds');
      yield* Fiber.join(fiber);
      expect(keysOf(state)).toHaveLength(5);
    }).pipe(Effect.provide(layer())),
  );

  // Herdr reports a Claude agent whose question waits as done, not blocked.
  it.effect('answers whatever status Herdr reports', () =>
    Effect.gen(function* () {
      const state = yield* waiting({ status: 'done' });

      yield* settled(answer([[3], [0, 2]]));

      expect(pressed(state)).toHaveLength(5);
    }).pipe(Effect.provide(layer())),
  );

  const refusals: ReadonlyArray<
    [string, Partial<Agent>, Array<ConversationEntry>, string, string]
  > = [
    ['a Pi agent', { kind: 'pi' }, [asks], dialog, 'toolu-q'],
    ['another call', {}, [asks], dialog, 'toolu-other'],
    [
      'a call that is not the latest entry',
      {},
      [asks, { type: 'assistant', id: 'a1', at: 2, text: 'Thanks.' }],
      dialog,
      'toolu-q',
    ],
    ['an answered call', {}, [{ ...asks, outcome: 'ok' }], dialog, 'toolu-q'],
    ['a screen without the question', {}, [asks], '❯ Try "fix the tests"', 'toolu-q'],
  ];

  it.effect.each(refusals)('refuses %s and presses nothing', ([, agent, entries, screen, call]) =>
    Effect.gen(function* () {
      const state = yield* waiting(agent, entries, screen);

      const error = yield* settled(answer([[3], [0, 2]], call).pipe(Effect.flip));

      expect(error._tag).toBe('QuestionNotWaitingError');
      expect(pressed(state)).toEqual([]);
      expect(activityIn(state)).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );

  describe('with own answers', () => {
    // The first question's rows as Claude Code v2.1.323 draws them below four options.
    const withRows = [
      '←  ☐ Color  ☐ Pets  ✔ Submit  →',
      'Pick a color?',
      '❯ 1. Red',
      '  2. Green',
      '  3. Blue',
      '  4. Yellow',
      '  5. Type something.',
      '────────────────',
      '  6. Chat about this',
      'Enter to select · Tab/Arrow keys to navigate · Esc to cancel',
    ].join('\n');

    const inputs = (state: FakeState['Service']) =>
      state.calls.filter((call) => call.method === 'sendKeys' || call.method === 'typeText');

    it.effect('presses the keys and types each own answer in order, and records them', () =>
      Effect.gen(function* () {
        const state = yield* waiting({}, [asks], withRows);

        yield* settled(answer([[], [1]], 'toolu-q', ['Purple', 'Hamster']));

        expect(inputs(state)).toEqual([
          { method: 'sendKeys', target: 'w1:p1', params: ['5'] },
          { method: 'typeText', target: 'w1:p1', params: 'Purple' },
          ...['enter', '2', 'down', 'down', 'down'].map((key) => ({
            method: 'sendKeys',
            target: 'w1:p1',
            params: [key],
          })),
          { method: 'typeText', target: 'w1:p1', params: 'Hamster' },
          ...['tab', 'enter', '1'].map((key) => ({
            method: 'sendKeys',
            target: 'w1:p1',
            params: [key],
          })),
        ]);
        expect(activityIn(state)).toMatchObject([
          { type: 'answered', excerpt: 'Purple; Dog, Hamster' },
        ]);
      }).pipe(Effect.provide(layer())),
    );

    it.effect('refuses own answers when the rows are not where the call puts them', () =>
      Effect.gen(function* () {
        const state = yield* waiting();

        const error = yield* settled(
          answer([[], [1]], 'toolu-q', ['Purple', '']).pipe(Effect.flip),
        );

        expect(error._tag).toBe('QuestionNotWaitingError');
        expect(inputs(state)).toEqual([]);
        expect(activityIn(state)).toEqual([]);
      }).pipe(Effect.provide(layer())),
    );

    it.effect('needs no rows when every own answer is empty', () =>
      Effect.gen(function* () {
        const state = yield* waiting();

        yield* settled(answer([[3], [0, 2]], 'toolu-q', ['', '']));

        expect(keysOf(state)).toEqual([['4'], ['1'], ['3'], ['right'], ['1']]);
      }).pipe(Effect.provide(layer())),
    );
  });

  describe('chat', () => {
    const chat = (call = 'toolu-q') => AgentsInbound.use((inbound) => inbound.chat('kirk', call));
    // The first question's rows as Claude Code v2.1.323 draws them below four options.
    const withRows = [
      '←  ☐ Color  ☐ Pets  ✔ Submit  →',
      'Pick a color?',
      '❯ 1. Red',
      '  4. Yellow',
      '  5. Type something.',
      '  6. Chat about this',
    ].join('\n');

    it.effect('chooses Chat about this and records it', () =>
      Effect.gen(function* () {
        const state = yield* waiting({}, [asks], withRows);

        yield* settled(chat());

        expect(pressed(state)).toEqual([{ method: 'sendKeys', target: 'w1:p1', params: ['6'] }]);
        expect(activityIn(state)).toMatchObject([{ type: 'chatted' }]);
      }).pipe(Effect.provide(layer())),
    );

    it.effect.each(refusals)('refuses %s and presses nothing', ([, agent, entries, screen, call]) =>
      Effect.gen(function* () {
        const state = yield* waiting(agent, entries, screen === dialog ? withRows : screen);

        const error = yield* chat(call).pipe(Effect.flip);

        expect(error._tag).toBe('QuestionNotWaitingError');
        expect(pressed(state)).toEqual([]);
        expect(activityIn(state)).toEqual([]);
      }).pipe(Effect.provide(layer())),
    );

    it.effect('refuses a dialog whose Chat about this is not where the call puts it', () =>
      Effect.gen(function* () {
        const state = yield* waiting();

        const error = yield* chat().pipe(Effect.flip);

        expect(error._tag).toBe('QuestionNotWaitingError');
        expect(pressed(state)).toEqual([]);
      }).pipe(Effect.provide(layer())),
    );
  });

  // As Claude Code v2.1.355 draws a lone question: no review, and no Chat about this.
  describe('in the Ask dialog', () => {
    const lone = { ...asks, questions: asks.questions.slice(1) } satisfies ConversationEntry;
    const askDialog = [
      '  Ask · Pets',
      '  Which pets?',
      '  ❯ 1. [ ] Cat',
      '    2. [ ] Dog',
      '    3. [ ] Fish',
      '    4. [ ] Type something else',
      '       Submit',
      '  ↑/↓ to navigate · space to toggle · esc to cancel',
    ].join('\n');

    it.effect('submits a lone multiple choice with an own answer without a review', () =>
      Effect.gen(function* () {
        const state = yield* waiting({}, [lone], askDialog);

        yield* settled(answer([[1]], 'toolu-q', ['Hamster']));

        expect(keysOf(state)).toEqual([['2'], ['down'], ['down'], ['down'], ['tab'], ['enter']]);
        expect(activityIn(state)).toMatchObject([{ type: 'answered', excerpt: 'Dog, Hamster' }]);
      }).pipe(Effect.provide(layer())),
    );

    it.effect('ends the questions with Escape to chat about them', () =>
      Effect.gen(function* () {
        const state = yield* waiting({}, [lone], askDialog);

        yield* settled(AgentsInbound.use((inbound) => inbound.chat('kirk', 'toolu-q')));

        expect(keysOf(state)).toEqual([['esc']]);
        expect(activityIn(state)).toMatchObject([{ type: 'chatted' }]);
      }).pipe(Effect.provide(layer())),
    );
  });

  it.effect('refuses answers that do not fit the call and presses nothing', () =>
    Effect.gen(function* () {
      const state = yield* waiting();

      const error = yield* settled(answer([[3, 1], [0]]).pipe(Effect.flip));

      expect(error).toEqual(
        new InvalidInputError({
          issues: [{ field: 'answers', message: 'Choose only one option for "Pick a color?".' }],
        }),
      );
      expect(pressed(state)).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );
});
