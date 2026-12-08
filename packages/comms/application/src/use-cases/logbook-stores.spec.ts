import { describe, expect, it } from '@effect/vitest';
import { DEFAULT_AUTOPILOT, newNight, type Mission } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import { MissionsStoreError } from '../errors.js';
import { AutopilotOutbound } from '../ports/autopilot.outbound.port.js';
import { MissionsOutbound } from '../ports/missions.outbound.port.js';
import { PlanetsOutbound } from '../ports/planets.outbound.port.js';
import { fakeLayer, FakeState } from '../testing/fakes.js';
import { logbookStoresLayer } from './logbook-stores.js';

const mission = (overrides: Partial<Mission> = {}): Mission => ({
  id: 'm1',
  planet: 'app',
  repository: { forge: 'gitea', host: 'gitea', owner: 'owner', name: 'app' },
  issue: { number: 7, title: 'Fix the header', url: 'http://gitea/owner/app/issues/7' },
  lane: 'hop',
  state: 'queued',
  sentAt: 1_000,
  ...overrides,
});

const layer = () => logbookStoresLayer.pipe(Layer.provideMerge(fakeLayer()));

const logged = (state: FakeState['Service']) =>
  state.logbook.map((entry) => `${entry.kind}/${entry.type} ${entry.planet ?? '-'}`);

describe('logbookStoresLayer', () => {
  it.effect('records what each save of the planets changed, against the last save', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      const planets = yield* PlanetsOutbound;
      const loaded = Option.getOrThrow(yield* planets.load);

      yield* planets.save({ planets: [...loaded.planets, { name: 'web', autonomy: 'manual' }] });
      yield* planets.save({ planets: [{ name: 'web', autonomy: 'missions' }] });

      expect(logged(state)).toEqual([
        'planets/registered web',
        'planets/unregistered app',
        'planets/autonomy web',
      ]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('records mission changes, and nothing for a save that failed', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      const missions = yield* MissionsOutbound;

      yield* missions.save({ missions: [mission()], seenAt: 0 });
      state.missionsFailure = 'The disk is full.';
      const failed = yield* missions
        .save({ missions: [mission({ state: 'working' })], seenAt: 0 })
        .pipe(Effect.flip);
      state.missionsFailure = undefined;
      yield* missions.save({ missions: [mission({ state: 'working' })], seenAt: 0 });

      expect(failed).toBeInstanceOf(MissionsStoreError);
      expect(state.logbook.map((entry) => entry.details['to'])).toEqual(['queued', 'working']);
    }).pipe(Effect.provide(layer())),
  );

  it.effect("records Autopilot's window, and saves although the logbook fails", () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      const autopilot = yield* AutopilotOutbound;
      const night = newNight('2026-12-03T23:00');

      yield* autopilot.save({ settings: DEFAULT_AUTOPILOT, triaged: [], night });
      state.logbookFailure = 'The database is down.';
      yield* autopilot.save({
        settings: DEFAULT_AUTOPILOT,
        triaged: [],
        night: { ...night, stopped: 'the budget is spent.' },
      });

      expect(logged(state)).toEqual(['autopilot/window-opened -']);
      expect(state.autopilot.night?.stopped).toBe('the budget is spent.');
    }).pipe(Effect.provide(layer())),
  );
});
