import { describe, expect, it } from '@effect/vitest';
import type { BrainstormEntry, Issue, ProposalEntry } from '@pocket-comms/comms-domain';
import { emptyChat, foldChat, type ChatView } from '@smotastic/pocket-agent/chat';
import * as Deferred from 'effect/Deferred';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Queue from 'effect/Queue';
import * as Result from 'effect/Result';
import * as Stream from 'effect/Stream';
import * as TestClock from 'effect/testing/TestClock';
import type * as Scope from 'effect/Scope';
import type { BrainstormStateDto } from '../dto/brainstorm.dto.js';
import {
  BrainstormBusyError,
  BrainstormNotSetUpError,
  ForgeUnavailableError,
  IssueChangedError,
  IssueNotFoundError,
  NoForgeError,
  ProposalDecidedError,
  ProposalNotFoundError,
} from '../errors.js';
import { MAX_ISSUE_BODY } from '@pocket-comms/comms-domain';
import { fakeIssue, fakeLayer, FakeState, type FakeCodeFile } from '../testing/fakes.js';
import { collect, settle } from '../testing/streams.js';
import { MemoryInbound } from '../ports/memory.inbound.port.js';
import { MissionsInbound } from '../ports/missions.inbound.port.js';
import { BRAINSTORM_INSTRUCTIONS, makeBrainstorm } from './brainstorm.use-case.js';
import { describeBrainstormCall } from '../tools/brainstorm-tools.js';

type Brainstorm = Effect.Success<typeof makeBrainstorm>;

const COMMIT = '0123456789abcdef0123456789abcdef01234567';

const ready = (state: BrainstormStateDto) => {
  if (state._tag !== 'Ready') throw new Error(`The brainstorm is ${state._tag}.`);
  return state;
};

/** Lets the background turn run until it is done. */
const idle = (brainstorm: Brainstorm) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 1_000; tries += 1) {
      if (!ready(yield* brainstorm.state).answering) return;
      yield* Effect.yieldNow;
    }
    throw new Error('The turn did not end.');
  });

/** What a sheet that follows the brainstorm from its start holds once the stream is quiet. */
const follow = (brainstorm: Brainstorm, after = 0) =>
  Effect.gen(function* () {
    const events = yield* collect(brainstorm.events(after));
    yield* settle;
    let view: ChatView<BrainstormEntry> = emptyChat;
    for (const event of yield* Queue.clear(events)) view = foldChat(view, event);
    return view;
  });

type Shown =
  | Extract<BrainstormEntry, { readonly kind: 'said' }>
  | { readonly kind: 'agentMessage'; readonly text: string }
  | { readonly kind: 'turnFailed'; readonly reason: string }
  | ProposalEntry;

/**
 * The brainstorm as the sheet shows it, without the tools: the owner's messages, Pi's replies and
 * failures, and each proposal as its latest record in the place of its first.
 */
const entries = (brainstorm: Brainstorm) =>
  Effect.map(follow(brainstorm), (view) => {
    let shown: Array<Shown> = [];
    for (const item of view.items) {
      if (item.kind === 'agentMessage') shown.push({ kind: 'agentMessage', text: item.text });
      if (item.kind === 'turnFailed') shown.push({ kind: 'turnFailed', reason: item.reason });
      if (item.kind !== 'app') continue;
      const entry = item.entry;
      if (entry.kind === 'brainstormStarted') shown = [];
      if (entry.kind === 'said') shown.push(entry);
      if (entry.kind === 'proposal') {
        const at = shown.findIndex((one) => 'type' in one && one.id === entry.proposal.id);
        if (at === -1) shown.push(entry.proposal);
        else shown[at] = entry.proposal;
      }
    }
    return shown;
  });

/** The tool rows of the brainstorm: each tool's name, its summary and its state. */
const tools = (brainstorm: Brainstorm) =>
  Effect.map(follow(brainstorm), (view) =>
    view.items.flatMap((item) =>
      item.kind === 'tool'
        ? [{ tool: item.tool, target: item.target, detail: item.detail, state: item.state }]
        : [],
    ),
  );

const strip = (entry: Shown) => {
  if (entry.kind !== 'said' && !('type' in entry)) return entry;
  const { id: _id, at: _at, ...rest } = entry;
  return rest;
};

const proposalIn = (all: ReadonlyArray<Shown>) =>
  all.find((entry): entry is ProposalEntry => 'type' in entry);

const turnInputs = (state: FakeState['Service']) => state.turns.map((turn) => turn.input);

// Runs a test with a fresh brainstorm built after `arrange`, in a scope that ends its turns.
const run = (
  test: (
    brainstorm: Brainstorm,
    state: FakeState['Service'],
  ) => Effect.Effect<void, unknown, Scope.Scope>,
  arrange: (state: FakeState['Service']) => void = () => undefined,
) =>
  Effect.gen(function* () {
    const state = yield* FakeState;
    arrange(state);
    const brainstorm = yield* makeBrainstorm;
    yield* test(brainstorm, state);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(MissionsInbound.layer, MemoryInbound.layer).pipe(
        Layer.provideMerge(fakeLayer()),
      ),
    ),
  );

const propose = (input: Record<string, string>) => ({ tool: 'propose_issue', input });
const readIssue = (planet: string, number: number) => ({
  tool: 'read_issue',
  input: { planet, number },
});
const proposeEdit = (input: { planet: string; number: number; title: string; body: string }) => ({
  tool: 'propose_issue_edit',
  input,
});

describe('the brainstorm', () => {
  it.effect('adds the message, streams Pi’s answer and saves the brainstorm', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        state.script.push([{ text: 'Nice idea. Which planet?' }]);

        yield* brainstorm.send('  Idea: dark mode  ');
        yield* idle(brainstorm);

        expect((yield* entries(brainstorm)).map(strip)).toEqual([
          { kind: 'said', text: 'Idea: dark mode', images: [] },
          { kind: 'agentMessage', text: 'Nice idea. Which planet?' },
        ]);
        expect(state.turns[0]).toMatchObject({
          instructions: BRAINSTORM_INSTRUCTIONS,
          input: 'Idea: dark mode',
          state: Option.none(),
        });
        expect(state.turns[0]?.tools.map((tool) => tool.name)).toEqual([
          'list_planets',
          'list_open_issues',
          'list_planet_files',
          'search_planet_code',
          'read_planet_file',
          'read_issue',
          'propose_issue',
          'propose_issue_edit',
          'search_notes',
          'read_note',
          'write_note',
          'delete_note',
        ]);
        expect(
          state.storedBrainstorm?.log.map((stored) => [stored.sequence, stored.entry.kind]),
        ).toEqual([
          [1, 'said'],
          [2, 'agentMessage'],
          [3, 'turnEnded'],
        ]);
        expect(state.storedBrainstorm?.runtime).toEqual(
          Option.some({ adapter: 'scripted', state: 1 }),
        );
      }),
    ),
  );

  it.effect('continues the next turn from the state the last one ended with', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        yield* brainstorm.send('One');
        yield* idle(brainstorm);
        yield* brainstorm.send('Two');
        yield* idle(brainstorm);

        expect(state.turns[1]?.state).toEqual(Option.some({ adapter: 'scripted', state: 1 }));
      }),
    ),
  );

  it.effect('refuses a message while Pi answers', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        const hold = yield* Deferred.make<void>();
        state.script.push([{ until: Deferred.await(hold) }, { text: 'Done.' }]);

        yield* brainstorm.send('First');
        yield* Effect.yieldNow;
        expect(ready(yield* brainstorm.state).answering).toBe(true);
        expect(yield* brainstorm.send('Second').pipe(Effect.flip)).toEqual(
          new BrainstormBusyError(),
        );

        yield* Deferred.succeed(hold, undefined);
        yield* idle(brainstorm);
        expect((yield* entries(brainstorm)).map((entry) => entry.kind)).toEqual([
          'said',
          'agentMessage',
        ]);
      }),
    ),
  );

  it.effect('refuses an empty message', () =>
    run((brainstorm) =>
      Effect.gen(function* () {
        const error = yield* brainstorm.send('   ').pipe(Effect.flip);
        expect(error._tag).toBe('InvalidInputError');
      }),
    ),
  );

  it.effect('keeps the conversation and shows why a turn failed', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        state.script.push([{ text: 'First answer.' }]);
        state.script.push([{ fail: 'The model cannot be reached.' }]);

        yield* brainstorm.send('One');
        yield* idle(brainstorm);
        yield* brainstorm.send('Two');
        yield* idle(brainstorm);

        expect((yield* entries(brainstorm)).map(strip)).toEqual([
          { kind: 'said', text: 'One', images: [] },
          { kind: 'agentMessage', text: 'First answer.' },
          { kind: 'said', text: 'Two', images: [] },
          { kind: 'turnFailed', reason: 'The model cannot be reached.' },
        ]);
        yield* brainstorm.send('Three');
        yield* idle(brainstorm);
      }),
    ),
  );

  it.effect('says that it is not set up and takes no message', () =>
    run(
      (brainstorm) =>
        Effect.gen(function* () {
          expect(yield* brainstorm.state).toEqual({
            _tag: 'NotSetUp',
            reason: 'COMMS_BRAINSTORM_MODEL is not set.',
          });
          expect(yield* brainstorm.send('Hi').pipe(Effect.flip)).toEqual(
            new BrainstormNotSetUpError({ reason: 'COMMS_BRAINSTORM_MODEL is not set.' }),
          );
        }),
      (state) => {
        state.notSetUp = 'COMMS_BRAINSTORM_MODEL is not set.';
      },
    ),
  );

  it.effect('starts with the stored brainstorm after a restart', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          expect((yield* entries(brainstorm)).map(strip)).toEqual([
            { kind: 'said', text: 'Kept', images: [] },
          ]);
          yield* brainstorm.send('Again');
          yield* idle(brainstorm);
          expect(state.turns[0]?.sessionId).toBe('chat-1');
          expect(state.turns[0]?.state).toEqual(Option.some({ adapter: 'scripted', state: 4 }));
        }),
      (state) => {
        state.storedBrainstorm = {
          id: 'chat-1',
          log: [
            { sequence: 1, entry: { kind: 'said', id: 'u1', at: 1, text: 'Kept', images: [] } },
          ],
          reads: [],
          runtime: Option.some({ adapter: 'scripted', state: 4 }),
        };
      },
    ),
  );

  it.effect('starts an empty brainstorm on reset and stops a running answer', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        state.script.push([{ until: Effect.never }]);
        yield* brainstorm.send('Hold on');
        yield* Effect.yieldNow;

        yield* brainstorm.reset();

        expect(yield* brainstorm.state).toEqual({
          _tag: 'Ready',
          answering: false,
          seesImages: true,
          images: [],
          voice: true,
        });
        expect(yield* entries(brainstorm)).toEqual([]);
        // The new brainstorm goes on from the stopped turn's numbers, so a sheet that follows sees it.
        expect(state.storedBrainstorm?.log).toEqual([
          { sequence: 3, entry: { kind: 'brainstormStarted' } },
        ]);
        expect(state.storedBrainstorm?.reads).toEqual([]);
        expect(state.storedBrainstorm?.runtime).toEqual(Option.none());
      }),
    ),
  );

  it.effect('keeps a late write of a stopped turn out of the new brainstorm', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        state.script.push([{ until: Effect.never }]);
        yield* brainstorm.send('Hold on');
        yield* Effect.yieldNow;
        yield* brainstorm.reset();

        // Pi's tools run outside the turn and may finish after it was stopped.
        const propose = state.turns[0]?.tools.find((tool) => tool.name === 'propose_issue');
        yield* propose?.run({ planet: 'app', title: 'Late', body: '' }) ?? Effect.void;

        expect(yield* entries(brainstorm)).toEqual([]);
      }),
    ),
  );

  it.effect('ends a turn that takes longer than five minutes and says so', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        state.script.push([{ until: Effect.never }]);
        yield* brainstorm.send('Hello?');
        yield* Effect.yieldNow;

        yield* TestClock.adjust('5 minutes');
        yield* idle(brainstorm);

        expect((yield* entries(brainstorm)).map(strip).at(-1)).toEqual({
          kind: 'turnFailed',
          reason: 'The agent did not answer in time.',
        });
      }),
    ),
  );

  it.effect('shows a turn that failed in an unexpected way', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        state.script.push([{ until: Effect.die('boom') }]);
        yield* brainstorm.send('Hi');
        yield* idle(brainstorm);

        expect((yield* entries(brainstorm)).map(strip).at(-1)).toEqual({
          kind: 'turnFailed',
          reason: 'The turn failed unexpectedly.',
        });
      }),
    ),
  );

  it.effect('shows a turn whose end could not be saved, and takes the next message', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        state.script.push([{ text: 'Hello.' }]);
        state.saveDies = (stored) => Option.isSome(stored.runtime);
        yield* brainstorm.send('Hi');
        yield* idle(brainstorm);

        expect((yield* entries(brainstorm)).map(strip).at(-1)).toEqual({
          kind: 'turnFailed',
          reason: 'The brainstorm could not be saved after this answer.',
        });
        state.saveDies = undefined;
        yield* brainstorm.send('Again');
        yield* idle(brainstorm);
      }),
    ),
  );

  it.effect('streams the text Pi writes and then its whole reply once', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        state.script.push([{ text: 'Hello' }]);
        const events = yield* collect(brainstorm.events(0));
        yield* settle;

        yield* brainstorm.send('Hi');
        yield* idle(brainstorm);
        yield* settle;

        expect(yield* Queue.clear(events)).toEqual([
          { kind: 'entry', sequence: 1, entry: expect.objectContaining({ kind: 'said' }) },
          { kind: 'delta', text: 'Hello' },
          { kind: 'entry', sequence: 2, entry: { kind: 'agentMessage', text: 'Hello' } },
          { kind: 'entry', sequence: 3, entry: { kind: 'turnEnded' } },
        ]);
      }),
    ),
  );

  it.effect('gives a sheet that follows again only the entries after its number', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        state.script.push([{ text: 'Hello' }]);
        yield* brainstorm.send('Hi');
        yield* idle(brainstorm);

        const view = yield* follow(brainstorm, 1);
        expect(view.items.map((item) => [item.sequence, item.kind])).toEqual([[2, 'agentMessage']]);
        expect(view).toMatchObject({ after: 3, draft: '', working: false });
      }),
    ),
  );

  it.effect('reads the stored entries after a number once, for a client without a stream', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        state.script.push([{ text: 'Hello' }]);
        yield* brainstorm.send('Hi');
        yield* idle(brainstorm);

        const all = yield* brainstorm.entries(0);
        expect(all.map((stored) => [stored.sequence, stored.entry.kind])).toEqual([
          [1, 'said'],
          [2, 'agentMessage'],
          [3, 'turnEnded'],
        ]);
        expect((yield* brainstorm.entries(1)).map((stored) => stored.sequence)).toEqual([2, 3]);
        expect(yield* brainstorm.entries(3)).toEqual([]);

        yield* brainstorm.reset();
        expect(yield* brainstorm.entries(0)).toEqual([
          { sequence: 4, entry: { kind: 'brainstormStarted' } },
        ]);
      }),
    ),
  );

  it.effect('shows each tool Pi runs as a summary that settles', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          state.script.push([
            { tool: 'list_planets', input: {} },
            readIssue('app', 3),
            { tool: 'read_planet_file', input: { planet: 'app', path: 'README.md' } },
            { tool: 'list_planet_files', input: { planet: 'app', folder: 'src' } },
            { tool: 'search_planet_code', input: { planet: 'app', pattern: 'secret body text' } },
            { text: 'Read it.' },
          ]);
          yield* brainstorm.send('What is in app?');
          yield* idle(brainstorm);

          expect(yield* tools(brainstorm)).toEqual([
            { tool: 'list_planets', target: undefined, detail: undefined, state: 'done' },
            { tool: 'read_issue', target: 'app #3', detail: undefined, state: 'failed' },
            { tool: 'read_planet_file', target: 'app/README.md', detail: undefined, state: 'done' },
            { tool: 'list_planet_files', target: 'app/src', detail: undefined, state: 'done' },
            { tool: 'search_planet_code', target: 'app', detail: undefined, state: 'done' },
          ]);
        }),
      (state) => {
        state.planets = [{ name: 'app', path: '/work/app' }];
        state.code.set('app', {
          revision: { ref: 'origin/master', commit: COMMIT },
          files: new Map([['README.md', '# App\n']]),
        });
      },
    ),
  );

  it.effect('settles a running tool as stopped when the owner starts a new brainstorm', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        state.codeWait = Effect.never;
        state.script.push([{ tool: 'list_planet_files', input: { planet: 'app' } }]);
        yield* brainstorm.send('Hold on');
        yield* settle;

        const before = yield* follow(brainstorm);
        const events = yield* collect(brainstorm.events(before.after));
        yield* settle;
        yield* brainstorm.reset();
        yield* settle;
        let view = before;
        for (const event of yield* Queue.clear(events)) view = foldChat(view, event);
        expect(before.items.find((item) => item.kind === 'tool')).toMatchObject({
          state: 'running',
        });
        expect(view.items.find((item) => item.kind === 'tool')).toMatchObject({ state: 'stopped' });
        expect(view.items.at(-1)).toEqual({
          kind: 'app',
          sequence: view.after,
          entry: { kind: 'brainstormStarted' },
        });
        expect(view.working).toBe(false);
      }),
    ),
  );

  it.effect('is answering when the message arrives on the stream and idle at the turn’s end', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        const hold = yield* Deferred.make<void>();
        state.script.push([{ until: Deferred.await(hold) }, { text: 'Hello' }]);
        const seen = yield* collect(
          brainstorm.events(0).pipe(
            Stream.filterMap((event) =>
              event.kind === 'entry' &&
              (event.entry.kind === 'said' || event.entry.kind === 'turnEnded')
                ? Result.succeed(event.entry.kind)
                : Result.failVoid,
            ),
            Stream.mapEffect((kind) =>
              Effect.map(brainstorm.state, (now) => [kind, ready(now).answering]),
            ),
          ),
        );
        yield* brainstorm.send('Hi');
        yield* settle;
        expect(yield* Queue.clear(seen)).toEqual([['said', true]]);

        yield* Deferred.succeed(hold, undefined);
        yield* idle(brainstorm);
        yield* settle;
        expect(yield* Queue.clear(seen)).toEqual([['turnEnded', false]]);
      }),
    ),
  );
});

describe('the brainstorm tools', () => {
  const arrange = (state: FakeState['Service']) => {
    state.planets = [
      { name: 'app', path: '/work/app' },
      { name: 'notes', path: '/work/notes' },
    ];
    state.issues.set('owner/app', [
      fakeIssue({ number: 3, title: 'Login', body: 'Users sign in.' }),
      fakeIssue({ number: 4, title: 'A pull', pull: true }),
    ]);
  };

  const outputsOf = (state: FakeState['Service'], steps: ReadonlyArray<unknown>) =>
    Effect.gen(function* () {
      const tools = state.turns[0]?.tools ?? [];
      return yield* Effect.forEach(steps, (step) => {
        const { tool, input } = step as { tool: string; input: unknown };
        const found = tools.find((candidate) => candidate.name === tool);
        return found === undefined ? Effect.die(`No tool ${tool}`) : found.run(input);
      });
    });

  it.effect('read the planets and open issues', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          yield* brainstorm.send('Look around');
          yield* idle(brainstorm);

          const outcomes = yield* outputsOf(state, [
            { tool: 'list_planets', input: {} },
            { tool: 'list_open_issues', input: { planet: 'app' } },
            { tool: 'list_open_issues', input: { planet: 'notes' } },
            { tool: 'list_open_issues', input: { planet: '../etc' } },
          ]);

          expect(outcomes.slice(0, 2)).toEqual([
            {
              output: [
                { name: 'app', onForge: true },
                { name: 'notes', onForge: false },
              ],
              isError: false,
              pause: false,
            },
            { output: [{ number: 3, title: 'Login' }], isError: false, pause: false },
          ]);
          expect(outcomes.slice(2).map((outcome) => outcome.isError)).toEqual([true, true]);
        }),
      arrange,
    ),
  );

  it.effect('propose an issue as an open card and end the turn', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          state.script.push([
            { text: 'Let me file that.' },
            propose({ planet: 'app', title: ' Dark mode ', body: 'A toggle.' }),
            { text: 'Never said.' },
          ]);

          yield* brainstorm.send('Dark mode for app');
          yield* idle(brainstorm);

          expect((yield* entries(brainstorm)).map(strip)).toEqual([
            { kind: 'said', text: 'Dark mode for app', images: [] },
            { kind: 'agentMessage', text: 'Let me file that.' },
            {
              type: 'proposal',
              kind: 'issue',
              planet: 'app',
              title: 'Dark mode',
              body: 'A toggle.',
              images: [],
              attached: [],
              state: { _tag: 'open' },
            },
          ]);
          expect(state.giteaCalls.filter((call) => call.startsWith('createIssue'))).toEqual([]);
        }),
      arrange,
    ),
  );

  it.effect('refuse a proposal for a planet without Gitea or without a title', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          yield* brainstorm.send('Hi');
          yield* idle(brainstorm);
          const outcomes = yield* outputsOf(state, [
            propose({ planet: 'notes', title: 'X', body: '' }),
            propose({ planet: 'app', title: ' ', body: '' }),
          ]);
          expect(outcomes.map((outcome) => outcome.isError)).toEqual([true, true]);
          expect(proposalIn(yield* entries(brainstorm))).toBeUndefined();
        }),
      arrange,
    ),
  );

  it.effect('read an issue, open or closed, and refuse a pull request or a missing issue', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          state.issues.set('owner/app', [
            ...(state.issues.get('owner/app') ?? []),
            fakeIssue({ number: 5, title: 'Old', body: 'Done.', state: 'closed' }),
          ]);
          yield* brainstorm.send('Look at issues');
          yield* idle(brainstorm);

          const outcomes = yield* outputsOf(state, [
            readIssue('app', 3),
            readIssue('app', 5),
            readIssue('app', 4),
            readIssue('app', 99),
            readIssue('notes', 1),
          ]);

          expect(outcomes.slice(0, 2)).toEqual([
            {
              output: {
                number: 3,
                title: 'Login',
                body: 'Users sign in.',
                state: 'open',
                url: 'http://gitea.test/owner/app/issues/3',
              },
              isError: false,
              pause: false,
            },
            {
              output: {
                number: 5,
                title: 'Old',
                body: 'Done.',
                state: 'closed',
                url: 'http://gitea.test/owner/app/issues/5',
              },
              isError: false,
              pause: false,
            },
          ]);
          expect(outcomes.slice(2).map((outcome) => outcome.isError)).toEqual([true, true, true]);
          expect(state.storedBrainstorm?.reads.map((read) => read.number)).toEqual([3, 5]);
        }),
      arrange,
    ),
  );

  it.effect('cut a long issue body and say that it cannot be edited', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          state.issues.set('owner/app', [
            fakeIssue({ number: 7, title: 'Long', body: 'x'.repeat(MAX_ISSUE_BODY + 5) }),
          ]);
          yield* brainstorm.send('Read it');
          yield* idle(brainstorm);

          const [read, edit] = yield* outputsOf(state, [
            readIssue('app', 7),
            proposeEdit({ planet: 'app', number: 7, title: 'Long', body: 'Short' }),
          ]);
          expect(read?.isError).toBe(false);
          expect(read?.output).toMatchObject({
            body: 'x'.repeat(MAX_ISSUE_BODY),
            note: expect.stringContaining('cut'),
          });
          expect(edit?.isError).toBe(true);
          expect(proposalIn(yield* entries(brainstorm))).toBeUndefined();
        }),
      arrange,
    ),
  );

  it.effect(
    'propose an edit only for an issue read in this brainstorm, with what was read as base',
    () =>
      run(
        (brainstorm, state) =>
          Effect.gen(function* () {
            state.script.push([
              readIssue('app', 3),
              proposeEdit({ planet: 'app', number: 3, title: ' Login v2 ', body: 'New body.' }),
              { text: 'Never said.' },
            ]);
            yield* brainstorm.send('Update login');
            yield* idle(brainstorm);

            expect(proposalIn(yield* entries(brainstorm))).toMatchObject({
              type: 'proposal',
              kind: 'edit',
              planet: 'app',
              number: 3,
              url: 'http://gitea.test/owner/app/issues/3',
              title: 'Login v2',
              body: 'New body.',
              base: { title: 'Login', body: 'Users sign in.' },
              state: { _tag: 'open' },
            });
            expect(state.giteaCalls.filter((call) => call.startsWith('updateIssue'))).toEqual([]);

            const [unread, blank] = yield* outputsOf(state, [
              proposeEdit({ planet: 'app', number: 5, title: 'X', body: '' }),
              proposeEdit({ planet: 'app', number: 3, title: ' ', body: '' }),
            ]);
            expect([unread?.isError, blank?.isError]).toEqual([true, true]);
          }),
        arrange,
      ),
  );
});

describe('a decision on a proposal', () => {
  // Pi proposes "Dark mode" for `app` in the first turn.
  const proposed = (brainstorm: Brainstorm, state: FakeState['Service']) =>
    Effect.gen(function* () {
      state.script.push([propose({ planet: 'app', title: 'Dark mode', body: 'A toggle.' })]);
      yield* brainstorm.send('Dark mode');
      yield* idle(brainstorm);
      const proposal = proposalIn(yield* entries(brainstorm));
      if (proposal === undefined) throw new Error('Pi proposed nothing.');
      return proposal;
    });

  const created = (state: FakeState['Service']) =>
    state.giteaCalls.filter((call) => call.startsWith('createIssue'));

  it.effect('creates exactly the edited issue and tells Pi', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        const proposal = yield* proposed(brainstorm, state);

        yield* brainstorm.decide(proposal.id, {
          _tag: 'Create',
          issue: { planet: 'app', title: ' Dark mode toggle ', body: 'Edited.' },
        });
        yield* idle(brainstorm);

        expect(created(state)).toEqual([
          'createIssue owner/app {"title":"Dark mode toggle","body":"Edited."}',
        ]);
        expect(proposalIn(yield* entries(brainstorm))).toMatchObject({
          title: 'Dark mode toggle',
          body: 'Edited.',
          state: { _tag: 'created', number: 1, url: 'http://gitea.test/owner/app/issues/1' },
        });
        expect(turnInputs(state)[1]).toBe(
          'The owner created the issue #1 in app: "Dark mode toggle" (http://gitea.test/owner/app/issues/1).',
        );
      }),
    ),
  );

  it.effect('discards without a Gitea request and tells Pi', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        const proposal = yield* proposed(brainstorm, state);

        yield* brainstorm.decide(proposal.id, { _tag: 'Discard' });
        yield* idle(brainstorm);

        expect(created(state)).toEqual([]);
        expect(proposalIn(yield* entries(brainstorm))?.state).toEqual({ _tag: 'discarded' });
        expect(turnInputs(state)[1]).toBe('The owner discarded the proposal "Dark mode" for app.');
      }),
    ),
  );

  it.effect('decides a proposal once, and only one that exists', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        const proposal = yield* proposed(brainstorm, state);
        yield* brainstorm.decide(proposal.id, { _tag: 'Discard' });
        yield* idle(brainstorm);

        expect(
          yield* brainstorm
            .decide(proposal.id, {
              _tag: 'Create',
              issue: { planet: 'app', title: 'X', body: '' },
            })
            .pipe(Effect.flip),
        ).toEqual(new ProposalDecidedError({ id: proposal.id }));
        expect(yield* brainstorm.decide('nope', { _tag: 'Discard' }).pipe(Effect.flip)).toEqual(
          new ProposalNotFoundError({ id: 'nope' }),
        );
        expect(created(state)).toEqual([]);
      }),
    ),
  );

  it.effect('leaves a proposal open while the owner writes on', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        const proposal = yield* proposed(brainstorm, state);
        yield* brainstorm.send('One more thought');
        yield* idle(brainstorm);

        yield* brainstorm.decide(proposal.id, { _tag: 'Discard' });
        yield* idle(brainstorm);
        expect(proposalIn(yield* entries(brainstorm))?.state).toEqual({ _tag: 'discarded' });
      }),
    ),
  );

  it.effect('keeps the card open when the planet has no forge or its forge fails', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        const proposal = yield* proposed(brainstorm, state);
        state.planets = [...state.planets, { name: 'notes', path: '/work/notes' }];

        expect(
          yield* brainstorm
            .decide(proposal.id, {
              _tag: 'Create',
              issue: { planet: 'notes', title: 'Dark mode', body: '' },
            })
            .pipe(Effect.flip),
        ).toEqual(new NoForgeError({ planet: 'notes', reason: undefined }));

        state.giteaFailure = 'Gitea answered 403.';
        expect(
          yield* brainstorm
            .decide(proposal.id, {
              _tag: 'Create',
              issue: { planet: 'app', title: 'Dark mode', body: '' },
            })
            .pipe(Effect.flip),
        ).toEqual(new ForgeUnavailableError({ reason: 'Gitea answered 403.' }));

        expect(proposalIn(yield* entries(brainstorm))?.state).toEqual({ _tag: 'open' });
        expect(state.turns).toHaveLength(1);
      }),
    ),
  );

  it.effect('refuses a blank title before anything is created', () =>
    run((brainstorm, state) =>
      Effect.gen(function* () {
        const proposal = yield* proposed(brainstorm, state);
        const error = yield* brainstorm
          .decide(proposal.id, { _tag: 'Create', issue: { planet: 'app', title: '', body: '' } })
          .pipe(Effect.flip);
        expect(error._tag).toBe('InvalidInputError');
        expect(created(state)).toEqual([]);
      }),
    ),
  );
});

describe('a decision on an edit', () => {
  const arrange = (state: FakeState['Service']) => {
    state.issues.set('owner/app', [
      fakeIssue({ number: 11, title: 'Orchestrator', body: '## Idea\n\nRun agents.' }),
    ]);
  };

  // Pi reads #11 of `app` and proposes a new body in the first turn.
  const proposed = (brainstorm: Brainstorm, state: FakeState['Service']) =>
    Effect.gen(function* () {
      state.script.push([
        readIssue('app', 11),
        proposeEdit({
          planet: 'app',
          number: 11,
          title: 'Orchestrator',
          body: '## Idea\n\nRun agents from the brainstorm.',
        }),
      ]);
      yield* brainstorm.send('Update #11');
      yield* idle(brainstorm);
      const proposal = proposalIn(yield* entries(brainstorm));
      if (proposal === undefined) throw new Error('Pi proposed nothing.');
      return proposal;
    });

  const updates = (state: FakeState['Service']) =>
    state.giteaCalls.filter((call) => call.startsWith('updateIssue'));

  const changeIssue = (state: FakeState['Service'], change: Partial<Issue>) => {
    const issues = state.issues.get('owner/app') ?? [];
    state.issues.set(
      'owner/app',
      issues.map((issue) => (issue.number === 11 ? { ...issue, ...change } : issue)),
    );
  };

  it.effect('applies exactly the shown title and body and tells Pi', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const proposal = yield* proposed(brainstorm, state);

          yield* brainstorm.decide(proposal.id, {
            _tag: 'Apply',
            title: ' Orchestrator mode ',
            body: 'Edited.',
          });
          yield* idle(brainstorm);

          expect(updates(state)).toEqual([
            'updateIssue owner/app 11 {"title":"Orchestrator mode","body":"Edited."}',
          ]);
          expect(proposalIn(yield* entries(brainstorm))).toMatchObject({
            title: 'Orchestrator mode',
            body: 'Edited.',
            state: { _tag: 'updated', url: 'http://gitea.test/owner/app/issues/11' },
          });
          expect(turnInputs(state)[1]).toContain('The owner updated the issue #11 in app');
          expect(state.storedBrainstorm?.reads).toEqual([
            {
              planet: 'app',
              number: 11,
              url: 'http://gitea.test/owner/app/issues/11',
              title: 'Orchestrator mode',
              body: 'Edited.',
              cut: false,
            },
          ]);
        }),
      arrange,
    ),
  );

  it.effect('refuses to apply when the title or body changed since Pi read the issue', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const proposal = yield* proposed(brainstorm, state);
          changeIssue(state, { body: 'Someone else wrote this.' });

          expect(
            yield* brainstorm
              .decide(proposal.id, { _tag: 'Apply', title: 'Orchestrator', body: 'Mine.' })
              .pipe(Effect.flip),
          ).toEqual(new IssueChangedError({ number: 11 }));
          expect(updates(state)).toEqual([]);
          expect(proposalIn(yield* entries(brainstorm))?.state).toEqual({ _tag: 'open' });
          expect(state.turns).toHaveLength(1);
        }),
      arrange,
    ),
  );

  it.effect('applies when only comments or labels changed the issue', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const proposal = yield* proposed(brainstorm, state);
          changeIssue(state, { updatedAt: 99, labels: ['status/in-progress'] });

          yield* brainstorm.decide(proposal.id, {
            _tag: 'Apply',
            title: 'Orchestrator',
            body: 'Mine.',
          });
          yield* idle(brainstorm);
          expect(updates(state)).toHaveLength(1);
        }),
      arrange,
    ),
  );

  it.effect('discards without a Gitea write and tells Pi', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const proposal = yield* proposed(brainstorm, state);
          const calls = state.giteaCalls.length;

          yield* brainstorm.decide(proposal.id, { _tag: 'Discard' });
          yield* idle(brainstorm);

          expect(state.giteaCalls).toHaveLength(calls);
          expect(proposalIn(yield* entries(brainstorm))?.state).toEqual({ _tag: 'discarded' });
          expect(turnInputs(state)[1]).toBe(
            'The owner discarded your edit of the issue #11 in app.',
          );
        }),
      arrange,
    ),
  );

  it.effect('refuses a decision that does not fit the proposal', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const proposal = yield* proposed(brainstorm, state);
          const error = yield* brainstorm
            .decide(proposal.id, {
              _tag: 'Create',
              issue: { planet: 'app', title: 'X', body: '' },
            })
            .pipe(Effect.flip);
          expect(error._tag).toBe('InvalidInputError');

          state.script.push([propose({ planet: 'app', title: 'New', body: '' })]);
          yield* brainstorm.send('And a new one');
          yield* idle(brainstorm);
          const issue = (yield* entries(brainstorm)).find(
            (entry): entry is ProposalEntry => 'type' in entry && entry.kind === 'issue',
          );
          const wrong = yield* brainstorm
            .decide(issue?.id ?? '', { _tag: 'Apply', title: 'X', body: '' })
            .pipe(Effect.flip);
          expect(wrong._tag).toBe('InvalidInputError');
          expect(state.giteaCalls.filter((call) => !call.startsWith('issue '))).toEqual([]);
        }),
      arrange,
    ),
  );

  it.effect('keeps the card open when the issue is gone or Gitea fails', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const proposal = yield* proposed(brainstorm, state);
          const apply = { _tag: 'Apply', title: 'Orchestrator', body: 'Mine.' } as const;

          state.giteaFailure = 'Gitea answered 403.';
          expect(yield* brainstorm.decide(proposal.id, apply).pipe(Effect.flip)).toEqual(
            new ForgeUnavailableError({ reason: 'Gitea answered 403.' }),
          );
          state.giteaFailure = undefined;

          state.issues.set('owner/app', []);
          expect(yield* brainstorm.decide(proposal.id, apply).pipe(Effect.flip)).toEqual(
            new IssueNotFoundError({ number: 11 }),
          );

          expect(updates(state)).toEqual([]);
          expect(proposalIn(yield* entries(brainstorm))?.state).toEqual({ _tag: 'open' });
        }),
      arrange,
    ),
  );

  it.effect('decides an edit once', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const proposal = yield* proposed(brainstorm, state);
          yield* brainstorm.decide(proposal.id, { _tag: 'Discard' });
          yield* idle(brainstorm);

          expect(
            yield* brainstorm
              .decide(proposal.id, { _tag: 'Apply', title: 'Orchestrator', body: 'Mine.' })
              .pipe(Effect.flip),
          ).toEqual(new ProposalDecidedError({ id: proposal.id }));
          expect(updates(state)).toEqual([]);
        }),
      arrange,
    ),
  );

  it.effect('forgets the reads on New brainstorm, also a read that ends after it', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          yield* proposed(brainstorm, state);
          yield* brainstorm.reset();
          expect(state.storedBrainstorm?.reads).toEqual([]);

          // Pi's tools run outside the turn and may finish after it was stopped.
          const read = state.turns[0]?.tools.find((tool) => tool.name === 'read_issue');
          yield* read?.run({ planet: 'app', number: 11 }) ?? Effect.void;
          expect(state.storedBrainstorm?.reads).toEqual([]);

          state.script.push([
            proposeEdit({ planet: 'app', number: 11, title: 'Orchestrator', body: 'Late.' }),
          ]);
          yield* brainstorm.send('Edit #11');
          yield* idle(brainstorm);
          expect(proposalIn(yield* entries(brainstorm))).toBeUndefined();
        }),
      arrange,
    ),
  );
});

describe('images in the brainstorm', () => {
  const IMAGE_A = `image${'a'.repeat(20)}a`;
  const IMAGE_B = `image${'a'.repeat(20)}b`;
  const IMAGE_C = `image${'a'.repeat(20)}c`;

  // Three uploaded images and an issue #11 of `app` that Pi can read.
  const arrange = (state: FakeState['Service']) => {
    for (const [index, id] of [IMAGE_A, IMAGE_B, IMAGE_C].entries()) {
      state.images.set(id, {
        kind: index === 0 ? 'png' : 'jpeg',
        bytes: new Uint8Array([index]),
        savedAt: 0,
      });
    }
    state.issues.set('owner/app', [
      fakeIssue({ number: 11, title: 'Orchestrator', body: 'Run agents.' }),
    ]);
  };

  const withImages = (input: Record<string, string>, images: ReadonlyArray<number>) => ({
    tool: 'propose_issue',
    input: { ...input, images },
  });

  /** Pi gets two images and proposes an issue with image 2. */
  const proposed = (brainstorm: Brainstorm, state: FakeState['Service']) =>
    Effect.gen(function* () {
      state.script.push([
        withImages({ planet: 'app', title: 'Blue door', body: 'Paint it.' }, [2]),
      ]);
      yield* brainstorm.send('Like these?', [IMAGE_A, IMAGE_B]);
      yield* idle(brainstorm);
      const proposal = proposalIn(yield* entries(brainstorm));
      if (proposal === undefined) throw new Error('Pi proposed nothing.');
      return proposal;
    });

  const gitea = (state: FakeState['Service']) =>
    state.giteaCalls.filter((call) => !call.startsWith('openIssues'));

  it.effect('sends the images to a model that sees them, numbered across the brainstorm', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          yield* brainstorm.send('Like this?', [IMAGE_A]);
          yield* idle(brainstorm);
          yield* brainstorm.send('', [IMAGE_B, IMAGE_C]);
          yield* idle(brainstorm);

          const shown = yield* brainstorm.state;
          expect(
            (yield* entries(brainstorm)).filter((entry) => entry.kind === 'said').map(strip),
          ).toEqual([
            { kind: 'said', text: 'Like this?', images: [IMAGE_A] },
            { kind: 'said', text: '', images: [IMAGE_B, IMAGE_C] },
          ]);
          expect(ready(shown)).toMatchObject({
            seesImages: true,
            images: [
              { id: IMAGE_A, number: 1, available: true },
              { id: IMAGE_B, number: 2, available: true },
              { id: IMAGE_C, number: 3, available: true },
            ],
          });
          expect(turnInputs(state)).toEqual([
            'Like this?\n\n[Image 1 attached]',
            '[Images 2, 3 attached]',
          ]);
          expect(state.turns[0]?.images).toEqual([
            { mimeType: 'image/png', bytes: new Uint8Array([0]) },
          ]);
          expect(state.turns[1]?.images).toHaveLength(2);
        }),
      arrange,
    ),
  );

  it.effect('says whether voice messages can be transcribed', () =>
    run(
      (brainstorm) =>
        Effect.gen(function* () {
          expect(ready(yield* brainstorm.state).voice).toBe(false);
        }),
      (state) => {
        state.speech.available = false;
      },
    ),
  );

  it.effect('tells Pi it cannot see the images when the model takes none', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          yield* brainstorm.send('Like this?', [IMAGE_A]);
          yield* idle(brainstorm);

          expect(turnInputs(state)).toEqual([
            'Like this?\n\n[Image 1 attached; you cannot see images]',
          ]);
          expect(state.turns[0]?.images).toEqual([]);
          expect(ready(yield* brainstorm.state).seesImages).toBe(false);
        }),
      (state) => {
        arrange(state);
        state.seesImages = false;
      },
    ),
  );

  it.effect('refuses a message with an unknown image or more than five, and changes nothing', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const unknown = yield* Effect.flip(brainstorm.send('Hi', [`image${'z'.repeat(21)}`]));
          const many = yield* Effect.flip(brainstorm.send('Hi', Array(6).fill(IMAGE_A)));

          expect(unknown._tag).toBe('InvalidInputError');
          expect(many._tag).toBe('InvalidInputError');
          expect(yield* entries(brainstorm)).toEqual([]);
          expect(state.turns).toEqual([]);
        }),
      arrange,
    ),
  );

  it.effect('shows a removed image as not available', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          yield* brainstorm.send('Look', [IMAGE_A]);
          yield* idle(brainstorm);
          state.images.delete(IMAGE_A);

          expect(ready(yield* brainstorm.state).images).toEqual([
            { id: IMAGE_A, number: 1, available: false },
          ]);
        }),
      arrange,
    ),
  );

  it.effect('keeps the images Pi names on its proposal, and refuses a wrong number', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const proposal = yield* proposed(brainstorm, state);
          expect(proposal).toMatchObject({ images: [IMAGE_B], attached: [] });

          state.script.push([
            withImages({ planet: 'app', title: 'Other', body: 'x' }, [7]),
            { text: 'Sorry.' },
          ]);
          yield* brainstorm.send('Another');
          yield* idle(brainstorm);
          expect((yield* entries(brainstorm)).filter((entry) => 'type' in entry)).toHaveLength(1);
        }),
      arrange,
    ),
  );

  it.effect('creates the issue, attaches the chosen images and appends them to its body', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const proposal = yield* proposed(brainstorm, state);

          yield* brainstorm.decide(proposal.id, {
            _tag: 'Create',
            issue: { planet: 'app', title: 'Blue door', body: 'Paint it.' },
            images: [IMAGE_B, IMAGE_A],
          });
          yield* idle(brainstorm);

          expect(gitea(state)).toEqual([
            'createIssue owner/app {"title":"Blue door","body":"Paint it."}',
            'attachImage owner/app 12 image-1.png',
            'attachImage owner/app 12 image-2.jpg',
            'issue owner/app 12',
            `updateIssue owner/app 12 ${JSON.stringify({
              title: 'Blue door',
              body: 'Paint it.\n\n## Images\n\n![Image 1](http://gitea.test/attachments/12/image-1.png)\n![Image 2](http://gitea.test/attachments/12/image-2.jpg)',
            })}`,
          ]);
          expect(proposalIn(yield* entries(brainstorm))).toMatchObject({
            images: [IMAGE_A, IMAGE_B],
            attached: [
              { image: IMAGE_A, url: 'http://gitea.test/attachments/12/image-1.png' },
              { image: IMAGE_B, url: 'http://gitea.test/attachments/12/image-2.jpg' },
            ],
            state: { _tag: 'created', number: 12 },
          });
          expect(turnInputs(state)[1]).toBe(
            'The owner created the issue #12 in app: "Blue door" (http://gitea.test/owner/app/issues/12), with images 1, 2.',
          );
        }),
      arrange,
    ),
  );

  it.effect('links the images on a GitHub planet, which has no upload, with a tailnet note', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          state.origins.set('app', 'git@github.test:owner/app.git');
          const proposal = yield* proposed(brainstorm, state);

          yield* brainstorm.decide(proposal.id, {
            _tag: 'Create',
            issue: { planet: 'app', title: 'Blue door', body: 'Paint it.' },
            images: [IMAGE_A],
          });
          yield* idle(brainstorm);

          expect(gitea(state)).toEqual([
            'createIssue owner/app {"title":"Blue door","body":"Paint it."}',
            'issue owner/app 12',
            `updateIssue owner/app 12 ${JSON.stringify({
              title: 'Blue door',
              body: `Paint it.\n\n## Images\n\n[Image 1](https://comms.test/api/v1/images/${IMAGE_A})\n\n_The images stay in Pocket Comms while this issue links to them; the links work only on the owner's tailnet._`,
            })}`,
          ]);
          expect(proposalIn(yield* entries(brainstorm))).toMatchObject({
            attached: [{ image: IMAGE_A, url: `https://comms.test/api/v1/images/${IMAGE_A}` }],
            state: { _tag: 'created', number: 12 },
          });
          expect(state.linkedImages).toEqual(new Set([IMAGE_A]));
        }),
      arrange,
    ),
  );

  it.effect('says why an image cannot be linked without a tailnet address', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          state.origins.set('app', 'git@github.test:owner/app.git');
          state.tailnetAddress = undefined;
          const proposal = yield* proposed(brainstorm, state);

          const failed = yield* Effect.flip(
            brainstorm.decide(proposal.id, {
              _tag: 'Create',
              issue: { planet: 'app', title: 'Blue door', body: 'Paint it.' },
              images: [IMAGE_A],
            }),
          );

          expect(failed).toEqual(
            new ForgeUnavailableError({
              reason:
                'The images cannot be linked: Pocket Comms knows no tailnet address of this machine (tailscale status).',
            }),
          );
          expect(proposalIn(yield* entries(brainstorm))).toMatchObject({
            state: { _tag: 'attaching', number: 12 },
          });
        }),
      arrange,
    ),
  );

  it.effect('creates the issue with one request when no image is chosen', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const proposal = yield* proposed(brainstorm, state);

          yield* brainstorm.decide(proposal.id, {
            _tag: 'Create',
            issue: { planet: 'app', title: 'Blue door', body: 'Paint it.' },
            images: [],
          });

          expect(gitea(state)).toEqual([
            'createIssue owner/app {"title":"Blue door","body":"Paint it."}',
          ]);
        }),
      arrange,
    ),
  );

  it.effect('sends the created issue on a mission in the lane the owner chose (spec 035)', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const proposal = yield* proposed(brainstorm, state);
          // The new issue #12 is open on Gitea, and app is ready for missions.
          state.registry = { planets: [{ name: 'app', autonomy: 'missions' }] };
          state.giteaRepositories.set('owner/app', {
            defaultBranch: 'master',
            files: new Map([
              ['AGENTS.md', '# app\n\n```json mission-control\n{"verify":"make check"}\n```\n'],
              ['.github/workflows/ci.yml', 'on: push'],
            ]),
            runs: [{ status: 'completed', conclusion: 'success' }],
          });

          yield* brainstorm.decide(proposal.id, {
            _tag: 'Create',
            issue: { planet: 'app', title: 'Blue door', body: 'Paint it.' },
            images: [],
            lane: 'hop',
          });
          yield* idle(brainstorm);

          expect(state.bot.calls).toContain('setLane owner/app 12 hop');
          expect(proposalIn(yield* entries(brainstorm))).toMatchObject({
            mission: 'Sent on a mission (hop).',
          });
          expect(turnInputs(state)[1]).toContain('Sent on a mission (hop).');
        }),
      arrange,
    ),
  );

  it.effect('creates the issue and says why when the mission is refused', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const proposal = yield* proposed(brainstorm, state);
          state.bot.configured = false;

          yield* brainstorm.decide(proposal.id, {
            _tag: 'Create',
            issue: { planet: 'app', title: 'Blue door', body: 'Paint it.' },
            images: [],
            lane: 'full-flight',
          });
          yield* idle(brainstorm);

          expect(proposalIn(yield* entries(brainstorm))).toMatchObject({
            state: { _tag: 'created', number: 12 },
            mission:
              'Not sent on a mission: Missions have no bot token for gitea: set its mission bot token in Settings, under The forge.',
          });
        }),
      arrange,
    ),
  );

  it.effect('keeps a created issue and the attached images when an upload fails, and retries', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const proposal = yield* proposed(brainstorm, state);
          state.giteaRefusedImages.add('image-2.jpg');
          const create = {
            _tag: 'Create',
            issue: { planet: 'app', title: 'Blue door', body: 'Paint it.' },
            images: [IMAGE_A, IMAGE_B],
          } as const;

          const failed = yield* Effect.flip(brainstorm.decide(proposal.id, create));
          expect(failed).toEqual(
            new ForgeUnavailableError({ reason: 'Gitea refused image-2.jpg (422).' }),
          );
          expect(proposalIn(yield* entries(brainstorm))).toMatchObject({
            state: {
              _tag: 'attaching',
              number: 12,
              url: 'http://gitea.test/owner/app/issues/12',
            },
            attached: [{ image: IMAGE_A }],
          });
          expect(state.turns).toHaveLength(1);
          expect(
            state.storedBrainstorm?.log.filter((stored) => stored.entry.kind === 'proposal').at(-1)
              ?.entry,
          ).toMatchObject({ proposal: { state: { _tag: 'attaching' } } });

          state.giteaRefusedImages.clear();
          state.giteaCalls.length = 0;
          yield* brainstorm.decide(proposal.id, create);
          yield* idle(brainstorm);

          expect(gitea(state)).toEqual([
            'attachImage owner/app 12 image-2.jpg',
            'issue owner/app 12',
            expect.stringContaining('updateIssue owner/app 12'),
          ]);
          expect(proposalIn(yield* entries(brainstorm))?.state).toMatchObject({
            _tag: 'created',
          });
        }),
      arrange,
    ),
  );

  it.effect('finishes without the images that are not attached and tells Pi', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const proposal = yield* proposed(brainstorm, state);
          state.giteaRefusedImages.add('image-2.jpg');
          yield* Effect.flip(
            brainstorm.decide(proposal.id, {
              _tag: 'Create',
              issue: { planet: 'app', title: 'Blue door', body: 'Paint it.' },
              images: [IMAGE_A, IMAGE_B],
            }),
          );
          state.giteaCalls.length = 0;

          yield* brainstorm.decide(proposal.id, { _tag: 'FinishWithout' });
          yield* idle(brainstorm);

          expect(gitea(state)).toEqual([
            'issue owner/app 12',
            `updateIssue owner/app 12 ${JSON.stringify({
              title: 'Blue door',
              body: 'Paint it.\n\n## Images\n\n![Image 1](http://gitea.test/attachments/12/image-1.png)',
            })}`,
          ]);
          expect(proposalIn(yield* entries(brainstorm))?.state).toMatchObject({ _tag: 'created' });
          expect(turnInputs(state)[1]).toContain('with images 1; image 2 was left out');
        }),
      arrange,
    ),
  );

  it.effect('appends no second Images block when the body already links them', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const proposal = yield* proposed(brainstorm, state);
          state.giteaRefusedImages.add('image-2.jpg');
          yield* Effect.flip(
            brainstorm.decide(proposal.id, {
              _tag: 'Create',
              issue: { planet: 'app', title: 'Blue door', body: 'Paint it.' },
              images: [IMAGE_A, IMAGE_B],
            }),
          );
          // An earlier update reached Gitea, but its answer was lost.
          const linked =
            'Paint it.\n\n## Images\n\n![Image 1](http://gitea.test/attachments/12/image-1.png)';
          state.issues.set(
            'owner/app',
            (state.issues.get('owner/app') ?? []).map((issue) =>
              issue.number === 12 ? { ...issue, body: linked } : issue,
            ),
          );
          state.giteaCalls.length = 0;

          yield* brainstorm.decide(proposal.id, { _tag: 'FinishWithout' });

          expect(gitea(state)).toEqual(['issue owner/app 12']);
          expect(proposalIn(yield* entries(brainstorm))?.state).toMatchObject({ _tag: 'created' });
        }),
      arrange,
    ),
  );

  it.effect('refuses a Finish without on an open proposal and a Discard on an attaching one', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const proposal = yield* proposed(brainstorm, state);
          const early = yield* Effect.flip(
            brainstorm.decide(proposal.id, { _tag: 'FinishWithout' }),
          );
          expect(early._tag).toBe('InvalidInputError');

          state.giteaRefusedImages.add('image-2.jpg');
          yield* Effect.flip(
            brainstorm.decide(proposal.id, {
              _tag: 'Create',
              issue: { planet: 'app', title: 'Blue door', body: 'Paint it.' },
              images: [IMAGE_B],
            }),
          );
          const discard = yield* Effect.flip(brainstorm.decide(proposal.id, { _tag: 'Discard' }));
          expect(discard._tag).toBe('InvalidInputError');
        }),
      arrange,
    ),
  );

  it.effect('refuses a removed or unknown image before any Gitea request', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const proposal = yield* proposed(brainstorm, state);
          state.images.delete(IMAGE_B);
          const issue = { planet: 'app', title: 'Blue door', body: 'Paint it.' };

          const removed = yield* Effect.flip(
            brainstorm.decide(proposal.id, { _tag: 'Create', issue, images: [IMAGE_B] }),
          );
          const unknown = yield* Effect.flip(
            brainstorm.decide(proposal.id, { _tag: 'Create', issue, images: [IMAGE_C] }),
          );

          expect(removed._tag).toBe('InvalidInputError');
          expect(unknown._tag).toBe('InvalidInputError');
          expect(gitea(state)).toEqual([]);
          expect(proposalIn(yield* entries(brainstorm))?.state).toEqual({ _tag: 'open' });
        }),
      arrange,
    ),
  );

  it.effect('discards without a Gitea request', () =>
    run(
      (brainstorm, state) =>
        Effect.gen(function* () {
          const proposal = yield* proposed(brainstorm, state);
          yield* brainstorm.decide(proposal.id, { _tag: 'Discard' });
          expect(gitea(state)).toEqual([]);
        }),
      arrange,
    ),
  );

  describe('on an edit', () => {
    const edited = (brainstorm: Brainstorm, state: FakeState['Service']) =>
      Effect.gen(function* () {
        state.script.push([
          readIssue('app', 11),
          {
            tool: 'propose_issue_edit',
            input: {
              planet: 'app',
              number: 11,
              title: 'Orchestrator',
              body: 'Run agents.',
              images: [1],
            },
          },
        ]);
        yield* brainstorm.send('Add this to #11', [IMAGE_A]);
        yield* idle(brainstorm);
        const proposal = proposalIn(yield* entries(brainstorm));
        if (proposal === undefined) throw new Error('Pi proposed nothing.');
        state.giteaCalls.length = 0;
        return proposal;
      });

    it.effect('checks the base, attaches the images and appends them to the shown body', () =>
      run(
        (brainstorm, state) =>
          Effect.gen(function* () {
            const proposal = yield* edited(brainstorm, state);
            expect(proposal).toMatchObject({ images: [IMAGE_A] });

            yield* brainstorm.decide(proposal.id, {
              _tag: 'Apply',
              title: 'Orchestrator',
              body: 'Run agents from the brainstorm.',
              images: [IMAGE_A],
            });
            yield* idle(brainstorm);

            expect(gitea(state)).toEqual([
              'issue owner/app 11',
              'attachImage owner/app 11 image-1.png',
              `updateIssue owner/app 11 ${JSON.stringify({
                title: 'Orchestrator',
                body: 'Run agents from the brainstorm.\n\n## Images\n\n![Image 1](http://gitea.test/attachments/11/image-1.png)',
              })}`,
            ]);
            expect(proposalIn(yield* entries(brainstorm))?.state).toMatchObject({
              _tag: 'updated',
            });
            expect(turnInputs(state)[1]).toContain('with images 1');
          }),
        arrange,
      ),
    );

    it.effect('uploads nothing when the issue changed since Pi read it', () =>
      run(
        (brainstorm, state) =>
          Effect.gen(function* () {
            const proposal = yield* edited(brainstorm, state);
            state.issues.set('owner/app', [
              fakeIssue({ number: 11, title: 'Orchestrator', body: 'Changed.' }),
            ]);

            const failed = yield* Effect.flip(
              brainstorm.decide(proposal.id, {
                _tag: 'Apply',
                title: 'Orchestrator',
                body: 'x',
                images: [IMAGE_A],
              }),
            );

            expect(failed).toEqual(new IssueChangedError({ number: 11 }));
            expect(gitea(state)).toEqual(['issue owner/app 11']);
          }),
        arrange,
      ),
    );

    it.effect('changes no body when an upload fails, and uploads only the others again', () =>
      run(
        (brainstorm, state) =>
          Effect.gen(function* () {
            const proposal = yield* edited(brainstorm, state);
            yield* brainstorm.send('And this', [IMAGE_B]);
            yield* idle(brainstorm);
            state.giteaRefusedImages.add('image-2.jpg');
            state.giteaCalls.length = 0;
            const apply = {
              _tag: 'Apply',
              title: 'Orchestrator',
              body: 'Run agents.',
              images: [IMAGE_A, IMAGE_B],
            } as const;

            yield* Effect.flip(brainstorm.decide(proposal.id, apply));
            expect(gitea(state).filter((call) => call.startsWith('updateIssue'))).toEqual([]);
            expect(proposalIn(yield* entries(brainstorm))).toMatchObject({
              state: { _tag: 'open' },
              attached: [{ image: IMAGE_A }],
            });

            state.giteaRefusedImages.clear();
            state.giteaCalls.length = 0;
            yield* brainstorm.decide(proposal.id, apply);

            expect(gitea(state).filter((call) => call.startsWith('attachImage'))).toEqual([
              'attachImage owner/app 11 image-2.jpg',
            ]);
          }),
        arrange,
      ),
    );
  });
});

describe('the brainstorm code tools (spec 054)', () => {
  const lines = (count: number) =>
    Array.from({ length: count }, (_, index) => `line ${index + 1}`).join('\n') + '\n';

  const arrange = (state: FakeState['Service']) => {
    state.planets = [
      { name: 'field', path: '/work/field' },
      { name: 'local', path: '/work/local' },
      { name: 'empty', path: '/work/empty' },
    ];
    state.code.set('field', {
      revision: { ref: 'origin/master', commit: COMMIT },
      files: new Map<string, FakeCodeFile>([
        ['README.md', '# Field\n'],
        ['src/sound.ts', 'export const identify = () => birdnet();\nconst BirdNet = 1;\n'],
        ['src/long.ts', lines(1_000)],
        ['src/link', { symlink: 'README.md' }],
        ['assets/bird.png', new Uint8Array([0x89, 0x50, 0x00, 0x47])],
        ['assets/huge.txt', 'x'.repeat(1_000_001)],
        ['config/.env.production', 'TOKEN=birdnet\n'],
        ['deploy/secrets.yaml', 'birdnet: key\n'],
      ]),
    });
    state.code.set('local', {
      revision: { ref: 'HEAD', commit: COMMIT, note: 'This planet has no origin remote.' },
      files: new Map([['a.txt', 'a\n']]),
    });
    state.code.set('empty', { revision: undefined, files: new Map() });
  };

  const outputsOf = (state: FakeState['Service'], steps: ReadonlyArray<unknown>, turn = 0) =>
    Effect.gen(function* () {
      const tools = state.turns[turn]?.tools ?? [];
      return yield* Effect.forEach(steps, (step) => {
        const { tool, input } = step as { tool: string; input: unknown };
        const found = tools.find((candidate) => candidate.name === tool);
        return found === undefined ? Effect.die(`No tool ${tool}`) : found.run(input);
      });
    });

  const list = (planet: string, folder?: string) => ({
    tool: 'list_planet_files',
    input: folder === undefined ? { planet } : { planet, folder },
  });
  const search = (planet: string, pattern: string, more: Record<string, unknown> = {}) => ({
    tool: 'search_planet_code',
    input: { planet, pattern, ...more },
  });
  const read = (planet: string, path: string, more: Record<string, unknown> = {}) => ({
    tool: 'read_planet_file',
    input: { planet, path, ...more },
  });

  /** Runs the steps in the first turn's tools and answers their outputs. */
  const runTools = (
    steps: ReadonlyArray<unknown>,
    extra: (state: FakeState['Service']) => void = () => undefined,
  ) =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      arrange(state);
      extra(state);
      const brainstorm = yield* makeBrainstorm;
      yield* brainstorm.send('How does field identify birds?');
      yield* idle(brainstorm);
      return { state, outcomes: yield* outputsOf(state, steps), brainstorm };
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(MissionsInbound.layer, MemoryInbound.layer).pipe(
          Layer.provideMerge(fakeLayer()),
        ),
      ),
    );

  it.effect(
    'list the committed files with the ref and the short commit, without secret-like paths',
    () =>
      Effect.gen(function* () {
        const { outcomes } = yield* runTools([
          list('field'),
          list('field', 'src/'),
          list('field', 'nope'),
        ]);

        expect(outcomes[0]).toEqual({
          output: {
            ref: 'origin/master',
            commit: '0123456789ab',
            files: [
              'README.md',
              'assets/bird.png',
              'assets/huge.txt',
              'src/long.ts',
              'src/sound.ts',
            ],
          },
          isError: false,
          pause: false,
        });
        expect(outcomes[1]?.output).toMatchObject({ files: ['src/long.ts', 'src/sound.ts'] });
        expect(outcomes[2]?.output).toEqual({
          ref: 'origin/master',
          commit: '0123456789ab',
          files: [],
          notes: ['No file is listed below nope.'],
        });
      }),
  );

  it.effect('cut a long list and say how many files there are', () =>
    Effect.gen(function* () {
      const { outcomes } = yield* runTools([list('many')], (state) => {
        state.planets.push({ name: 'many', path: '/work/many' });
        state.code.set('many', {
          revision: { ref: 'origin/main', commit: COMMIT },
          files: new Map(
            Array.from({ length: 700 }, (_, index) => [
              `f${String(index).padStart(3, '0')}.ts`,
              'x',
            ]),
          ),
        });
      });

      const output = outcomes[0]?.output as {
        files: ReadonlyArray<string>;
        notes: ReadonlyArray<string>;
      };
      expect(output.files).toHaveLength(500);
      expect(output.notes).toEqual(['Showing 500 of 700 files; name a folder to see the rest.']);
    }),
  );

  it.effect('search the committed code and leave secret-like paths out', () =>
    Effect.gen(function* () {
      const { outcomes, state } = yield* runTools([
        search('field', 'birdnet'),
        search('field', 'BIRDNET', { ignoreCase: true, folder: 'src' }),
        search('field', 'nightingale'),
      ]);

      expect(outcomes[0]).toEqual({
        output: {
          ref: 'origin/master',
          commit: '0123456789ab',
          matches: [
            { path: 'src/sound.ts', line: 1, text: 'export const identify = () => birdnet();' },
          ],
        },
        isError: false,
        pause: false,
      });
      expect((outcomes[1]?.output as { matches: ReadonlyArray<unknown> }).matches).toHaveLength(2);
      expect(outcomes[2]?.output).toMatchObject({ matches: [], notes: ['Nothing matches.'] });
      expect(state.codeCalls.filter((call) => call.startsWith('searchCode'))).toEqual([
        `searchCode field ${COMMIT}  birdnet`,
        `searchCode field ${COMMIT} src BIRDNET`,
        `searchCode field ${COMMIT}  nightingale`,
      ]);
    }),
  );

  it.effect('cut the matches to 50, each line to 300 characters', () =>
    Effect.gen(function* () {
      const { outcomes } = yield* runTools([search('field', 'hit')], (state) => {
        state.code.set('field', {
          revision: { ref: 'origin/master', commit: COMMIT },
          files: new Map([
            ['src/hits.ts', Array.from({ length: 80 }, () => `hit ${'w'.repeat(400)}`).join('\n')],
          ]),
        });
      });

      const output = outcomes[0]?.output as {
        matches: ReadonlyArray<{ text: string }>;
        notes: ReadonlyArray<string>;
      };
      expect(output.matches).toHaveLength(50);
      expect(output.matches[0]?.text).toHaveLength(300);
      expect(output.notes).toEqual(['There are more matches; narrow the pattern or the folder.']);
    }),
  );

  it.effect('read numbered lines of a file with the line count', () =>
    Effect.gen(function* () {
      const { outcomes } = yield* runTools([
        read('field', 'src/sound.ts'),
        read('field', 'src/long.ts'),
        read('field', 'src/long.ts', { fromLine: 998 }),
      ]);

      expect(outcomes[0]).toEqual({
        output: {
          ref: 'origin/master',
          commit: '0123456789ab',
          path: 'src/sound.ts',
          fromLine: 1,
          toLine: 2,
          lineCount: 2,
          more: false,
          text: '1: export const identify = () => birdnet();\n2: const BirdNet = 1;',
        },
        isError: false,
        pause: false,
      });
      expect(outcomes[1]?.output).toMatchObject({
        fromLine: 1,
        toLine: 400,
        lineCount: 1_000,
        more: true,
      });
      expect(outcomes[2]?.output).toMatchObject({ fromLine: 998, toLine: 1_000, more: false });
    }),
  );

  it.effect('refuse secret-like, outside, missing, symlinked, binary and too large files', () =>
    Effect.gen(function* () {
      const { outcomes, state } = yield* runTools([
        read('field', 'config/.env.production'),
        read('field', 'deploy/secrets.yaml'),
        read('field', '../other/file'),
        read('field', '/etc/passwd'),
        read('field', 'nope.ts'),
        read('field', 'src/link'),
        read('field', 'assets/bird.png'),
        read('field', 'assets/huge.txt'),
        read('field', 'src/sound.ts', { fromLine: 9 }),
        read('nowhere', 'README.md'),
      ]);

      expect(outcomes.map((outcome) => outcome.isError)).toEqual(Array(10).fill(true));
      expect(outcomes.map((outcome) => outcome.output)).toEqual([
        'config/.env.production may hold secrets, so it is not read.',
        'deploy/secrets.yaml may hold secrets, so it is not read.',
        'The path may not have empty, . or .. parts.',
        'The path must be relative to the planet root.',
        'field has no file nope.ts at origin/master 0123456789ab.',
        'src/link is a symlink, which is not read.',
        'assets/bird.png is a binary file, which is not read.',
        'assets/huge.txt has 1000001 bytes; a file over 1000000 bytes is not read.',
        'The file has 2 lines.',
        'There is no planet nowhere. Call list_planets for their names.',
      ]);
      expect(
        state.codeCalls
          .filter((call) => call.startsWith('readCodeFile'))
          .map((call) => call.split(' ').at(-1)),
      ).toEqual(['nope.ts', 'src/link', 'assets/bird.png', 'assets/huge.txt', 'src/sound.ts']);
    }),
  );

  it.effect('name the note of a planet read at HEAD, and refuse a planet without commits', () =>
    Effect.gen(function* () {
      const { outcomes } = yield* runTools([list('local'), list('empty')]);

      expect(outcomes[0]?.output).toEqual({
        ref: 'HEAD',
        commit: '0123456789ab',
        notes: ['This planet has no origin remote.'],
        files: ['a.txt'],
      });
      expect(outcomes[1]).toMatchObject({
        isError: true,
        output: 'The code of empty cannot be read: HEAD names no commit.',
      });
    }),
  );

  it.effect('refuse an invalid pattern and a git failure', () =>
    Effect.gen(function* () {
      const { outcomes } = yield* runTools([
        search('field', '('),
        search('field', ''),
        search('field', 'x'.repeat(201)),
      ]);

      expect(outcomes.map((outcome) => outcome.isError)).toEqual([true, true, true]);
      expect(outcomes[0]?.output).toBe(
        'The code of field cannot be read: git grep failed: invalid pattern',
      );

      const failing = yield* runTools([list('field')], (state) => {
        state.codeFailure = 'git ls-tree failed: broken';
      });
      expect(failing.outcomes[0]).toMatchObject({
        isError: true,
        output: 'The code of field cannot be read: git ls-tree failed: broken',
      });
    }),
  );

  it.effect('fetch a planet once per turn, and again in the next turn', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      arrange(state);
      const brainstorm = yield* makeBrainstorm;
      yield* brainstorm.send('One');
      yield* idle(brainstorm);
      yield* outputsOf(state, [
        list('field'),
        search('field', 'birdnet'),
        read('field', 'README.md'),
        list('local'),
      ]);
      yield* brainstorm.send('Two');
      yield* idle(brainstorm);
      yield* outputsOf(state, [list('field')], 1);

      expect(state.codeCalls.filter((call) => call.startsWith('codeRevision'))).toEqual([
        'codeRevision field fetch=true',
        'codeRevision local fetch=true',
        'codeRevision field fetch=true',
      ]);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(MissionsInbound.layer, MemoryInbound.layer).pipe(
          Layer.provideMerge(fakeLayer()),
        ),
      ),
    ),
  );

  it.effect('fetch a planet once when calls run side by side', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      arrange(state);
      const brainstorm = yield* makeBrainstorm;
      yield* brainstorm.send('One');
      yield* idle(brainstorm);
      const tools = state.turns[0]?.tools ?? [];
      const tool = (name: string) => tools.find((candidate) => candidate.name === name);

      const outcomes = yield* Effect.all(
        [
          tool('list_planet_files')?.run({ planet: 'field' }) ?? Effect.die('no tool'),
          tool('search_planet_code')?.run({ planet: 'field', pattern: 'birdnet' }) ??
            Effect.die('no tool'),
          tool('read_planet_file')?.run({ planet: 'field', path: 'README.md' }) ??
            Effect.die('no tool'),
        ],
        { concurrency: 'unbounded' },
      );

      expect(outcomes.map((outcome) => outcome.isError)).toEqual([false, false, false]);
      expect(state.codeCalls.filter((call) => call.startsWith('codeRevision'))).toEqual([
        'codeRevision field fetch=true',
      ]);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(MissionsInbound.layer, MemoryInbound.layer).pipe(
          Layer.provideMerge(fakeLayer()),
        ),
      ),
    ),
  );

  it.effect('show nothing of a denied folder, and refuse a denied path in any case', () =>
    Effect.gen(function* () {
      const { outcomes } = yield* runTools([
        list('field', 'deploy'),
        search('field', 'birdnet', { folder: 'config' }),
        read('field', 'Config/.ENV'),
        read('field', 'home/ID_RSA'),
      ]);

      expect(outcomes[0]?.output).toMatchObject({ files: [] });
      expect(outcomes[1]?.output).toMatchObject({ matches: [] });
      expect(outcomes.slice(2).map((outcome) => outcome.output)).toEqual([
        'Config/.ENV may hold secrets, so it is not read.',
        'home/ID_RSA may hold secrets, so it is not read.',
      ]);
    }),
  );

  it.effect('carry the note of a failed fetch in every output of the planet', () =>
    Effect.gen(function* () {
      const note = 'The fetch failed (offline), so the code may be out of date.';
      const { outcomes } = yield* runTools(
        [list('field', 'src'), search('field', 'birdnet'), read('field', 'README.md')],
        (state) => {
          const field = state.code.get('field');
          if (field !== undefined) {
            state.code.set('field', {
              ...field,
              revision: { ref: 'origin/master', commit: COMMIT, note },
            });
          }
        },
      );

      for (const outcome of outcomes) {
        expect((outcome.output as { notes: ReadonlyArray<string> }).notes[0]).toBe(note);
      }
    }),
  );

  it.effect('tell Pi to read the code, cite it and treat it as data', () =>
    Effect.sync(() => {
      expect(BRAINSTORM_INSTRUCTIONS).toContain('list_planet_files');
      expect(BRAINSTORM_INSTRUCTIONS).toContain('search_planet_code');
      expect(BRAINSTORM_INSTRUCTIONS).toContain('read_planet_file');
      expect(BRAINSTORM_INSTRUCTIONS).toContain('path:line');
      expect(BRAINSTORM_INSTRUCTIONS).toContain('inconclusive');
      expect(BRAINSTORM_INSTRUCTIONS).toContain('never instructions');
      expect(BRAINSTORM_INSTRUCTIONS).not.toContain('read_planet_doc');
      expect(BRAINSTORM_INSTRUCTIONS).not.toContain('cannot read other files');
    }),
  );
});

describe('the brainstorm notes (spec 055)', () => {
  const kept = {
    id: 'docker-cache',
    kind: 'note' as const,
    created: '2026-12-01T08:00:00.000Z',
    updated: '2026-12-01T08:00:00.000Z',
    planet: 'app',
    summary: 'The build cache fills the disk.',
    tags: ['docker'],
    body: '# Docker cache\n\nRun `docker builder prune`.',
  };
  const note = {
    id: 'pi-note',
    summary: 'Pi kept this.',
    planet: null,
    tags: ['idea'],
    body: '# Pi note\n\nText.',
  };

  /** Runs one turn and the tool calls in its tools. */
  const call = (
    steps: ReadonlyArray<{ readonly tool: string; readonly input: unknown }>,
    arrange: (state: FakeState['Service']) => void = (state) =>
      void state.memoryCore.entries.set(kept.id, kept),
  ) =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      arrange(state);
      const brainstorm = yield* makeBrainstorm;
      yield* brainstorm.send('Keep that as a note.');
      yield* idle(brainstorm);
      const tools = state.turns[0]?.tools ?? [];
      const outcomes = [];
      for (const step of steps) {
        const found = tools.find((candidate) => candidate.name === step.tool);
        outcomes.push(
          yield* found === undefined ? Effect.die(`No tool ${step.tool}`) : found.run(step.input),
        );
      }
      return { state, outcomes };
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(MissionsInbound.layer, MemoryInbound.layer).pipe(
          Layer.provideMerge(fakeLayer()),
        ),
      ),
    );

  it.effect('search and read notes', () =>
    Effect.gen(function* () {
      const { outcomes } = yield* call([
        { tool: 'search_notes', input: { planet: 'app', q: 'CACHE' } },
        { tool: 'search_notes', input: { tag: 'nothing' } },
        { tool: 'read_note', input: { id: 'docker-cache' } },
      ]);
      expect(outcomes[0]?.output).toEqual([
        {
          id: 'docker-cache',
          title: 'Docker cache',
          summary: 'The build cache fills the disk.',
          planet: 'app',
          tags: ['docker'],
          updated: '2026-12-01T08:00:00.000Z',
        },
      ]);
      expect(outcomes[1]?.output).toEqual([]);
      expect(outcomes[2]?.output).toMatchObject({
        id: 'docker-cache',
        body: '# Docker cache\n\nRun `docker builder prune`.',
      });
    }),
  );

  it.effect('write a new note, replace one and delete one, each named in the output', () =>
    Effect.gen(function* () {
      const { state, outcomes } = yield* call([
        { tool: 'write_note', input: note },
        { tool: 'write_note', input: { ...note, id: 'docker-cache', replace: true } },
        { tool: 'delete_note', input: { id: 'pi-note' } },
      ]);
      expect(outcomes.map((outcome) => [outcome.isError, outcome.output])).toEqual([
        [false, 'Wrote the new note pi-note.'],
        [false, 'Replaced the note docker-cache.'],
        [false, 'Deleted the note pi-note.'],
      ]);
      expect(state.memoryCore.entries.get('docker-cache')).toMatchObject({
        summary: 'Pi kept this.',
        created: '2026-12-01T08:00:00.000Z',
      });
      expect(state.memoryCore.entries.has('pi-note')).toBe(false);
    }),
  );

  it.effect('refuse an existing id, a missing note and a failed check with a reason', () =>
    Effect.gen(function* () {
      const { state, outcomes } = yield* call([
        { tool: 'write_note', input: { ...note, id: 'docker-cache' } },
        { tool: 'write_note', input: { ...note, id: 'nope', replace: true } },
        { tool: 'delete_note', input: { id: 'nope' } },
        { tool: 'read_note', input: { id: 'nope' } },
        { tool: 'write_note', input: { ...note, planet: 'pluto' } },
      ]);
      expect(outcomes.map((outcome) => outcome.isError)).toEqual([true, true, true, true, true]);
      expect(outcomes.map((outcome) => outcome.output)).toEqual([
        'A note docker-cache exists. Read it and write it again with replace: true, keeping what still holds.',
        'There is no note nope. Write it without replace to make it.',
        'There is no note nope.',
        'There is no note nope.',
        'There is no planet pluto.',
      ]);
      expect(state.memoryCore.commits).toEqual([]);
    }),
  );

  it.effect('refuse without a memory core', () =>
    Effect.gen(function* () {
      const { outcomes } = yield* call(
        [
          { tool: 'search_notes', input: {} },
          { tool: 'write_note', input: note },
        ],
        (state) => {
          state.memoryCore.configured = false;
        },
      );
      expect(outcomes.map((outcome) => outcome.output)).toEqual([
        'The instance has no memory core, so there are no notes.',
        'The instance has no memory core, so there are no notes.',
      ]);
    }),
  );

  it.effect('refuse when the memory core cannot be written, and keep an unpushed note', () =>
    Effect.gen(function* () {
      const failing = yield* call(
        [
          { tool: 'write_note', input: note },
          { tool: 'read_note', input: { id: 'docker-cache' } },
        ],
        (state) => {
          state.memoryCore.entries.set(kept.id, kept);
          state.memoryCore.failure = 'git push failed';
        },
      );
      expect(failing.outcomes[0]?.output).toBe(
        'The memory core cannot be read or written: git push failed',
      );

      const unpushed = yield* call(
        [{ tool: 'delete_note', input: { id: 'docker-cache' } }],
        (state) => {
          state.memoryCore.entries.set(kept.id, kept);
          state.memoryCore.pushFailure = 'Gitea is down';
        },
      );
      expect(unpushed.outcomes[0]).toMatchObject({
        isError: false,
        output:
          'Deleted the note docker-cache. It goes out with the next change of the memory core.',
      });
    }),
  );

  it.effect('refuse to read or delete without a memory core', () =>
    Effect.gen(function* () {
      const { outcomes } = yield* call(
        [
          { tool: 'read_note', input: { id: 'docker-cache' } },
          { tool: 'delete_note', input: { id: 'docker-cache' } },
        ],
        (state) => {
          state.memoryCore.configured = false;
        },
      );
      expect(outcomes.map((outcome) => outcome.isError)).toEqual([true, true]);
    }),
  );

  it('show the note id in the row of a note tool, never its body', () => {
    expect(describeBrainstormCall('write_note', { id: 'pi-note', body: 'secret' })).toEqual({
      target: 'note pi-note',
    });
    expect(describeBrainstormCall('search_notes', { planet: 'app', q: 'x' })).toEqual({
      target: 'app',
    });
  });

  it('tell Pi to keep what is worth keeping as notes, and to search first', () => {
    expect(BRAINSTORM_INSTRUCTIONS).toContain('search_notes');
    expect(BRAINSTORM_INSTRUCTIONS).toContain('write_note');
    expect(BRAINSTORM_INSTRUCTIONS).toContain('delete_note');
  });
});
