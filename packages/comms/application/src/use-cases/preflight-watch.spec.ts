import { describe, expect, it } from '@effect/vitest';
import { PREFLIGHT_WATCH_MS } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { TestClock } from 'effect/testing';
import { PlanetsInbound } from '../ports/planets.inbound.port.js';
import { fakeLayer, FakeState } from '../testing/fakes.js';
import { settle } from '../testing/streams.js';
import { makeRecordLogbook } from './logbook-record.js';

const ready = (state: FakeState['Service'], green: boolean) => {
  state.giteaRepositories.set('owner/app', {
    defaultBranch: 'master',
    files: new Map([
      ['AGENTS.md', '# app\n\n```json mission-control\n{"verify":"make check"}\n```\n'],
      ['.github/workflows/ci.yml', 'on: push'],
    ]),
    runs: [{ status: 'completed', conclusion: green ? 'success' : 'failure' }],
  });
};

const preflights = (state: FakeState['Service']) =>
  state.logbook.filter((entry) => entry.kind === 'preflight').map((entry) => entry.type);

/** Runs `body` with the planets' layer, and so its background check, started. */
const withWatch = <A, E, R>(body: Effect.Effect<A, E, R>) =>
  Effect.scoped(
    Layer.build(PlanetsInbound.layer).pipe(Effect.andThen(settle), Effect.andThen(body)),
  );

const interval = TestClock.adjust(PREFLIGHT_WATCH_MS).pipe(Effect.andThen(settle));

describe('the background preflight check', () => {
  it.effect('logs the first result, then only a change of go or no-go', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      ready(state, true);

      yield* withWatch(
        Effect.gen(function* () {
          expect(preflights(state)).toEqual([]);
          yield* interval;
          yield* interval;
          ready(state, false);
          yield* interval;
        }),
      );

      expect(preflights(state)).toEqual(['go', 'no-go']);
      expect(state.logbook.at(-1)?.text).toMatch(/^app's preflight turned no-go: ci-green: /u);
    }).pipe(Effect.provide(fakeLayer())),
  );

  it.effect('logs nothing again after a restart when the result did not change', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      ready(state, true);

      yield* withWatch(interval);
      yield* withWatch(interval);

      expect(preflights(state)).toEqual(['go']);
    }).pipe(Effect.provide(fakeLayer())),
  );

  it.effect('checks a planet at once when one of its missions merged', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      ready(state, false);

      yield* withWatch(
        Effect.gen(function* () {
          const { record } = yield* makeRecordLogbook;
          yield* record([
            {
              kind: 'missions',
              type: 'state',
              planet: 'app',
              text: 'Mission #7: pull request → merged.',
              details: { from: 'pull-request', to: 'merged' },
            },
          ]);
          yield* settle;
        }),
      );

      expect(preflights(state)).toEqual(['no-go']);
    }).pipe(Effect.provide(fakeLayer())),
  );

  it.effect('does not run while the logbook is not set up', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      ready(state, true);
      state.logbookSetUp = false;

      yield* withWatch(interval);

      expect(state.giteaCalls).toEqual([]);
    }).pipe(Effect.provide(fakeLayer())),
  );
});
