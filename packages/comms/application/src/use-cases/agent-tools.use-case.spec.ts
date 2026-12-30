import { describe, expect, it } from '@effect/vitest';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import * as Stream from 'effect/Stream';
import { AgentToolsInbound } from '../ports/agent-tools.inbound.port.js';
import { AgentsInbound } from '../ports/agents.inbound.port.js';
import {
  InstanceSettingsOutbound,
  type StoredInstanceSettings,
} from '../ports/instance-settings.outbound.port.js';
import { IssuesInbound } from '../ports/issues.inbound.port.js';
import { MissionsInbound } from '../ports/missions.inbound.port.js';
import { PlanetsInbound } from '../ports/planets.inbound.port.js';
import { fakeLayer } from '../testing/fakes.js';

const TOKEN = 'tool-token-for-tests-0000000000000000';

const stored = (toolTokens: StoredInstanceSettings['toolTokens']): StoredInstanceSettings => ({
  values: {},
  secrets: {},
  unreadable: [],
  botTokens: {},
  unreadableBotTokens: [],
  buddyTokens: {},
  unreadableBuddyTokens: [],
  toolTokens,
  unreadableToolTokens: [],
  problem: undefined,
});

const run = (
  test: (
    tools: AgentToolsInbound['Service'],
    tokens: Map<string, Redacted.Redacted<string>>,
  ) => Effect.Effect<void>,
) => {
  const tokens = new Map([['pocket-bridge', Redacted.make(TOKEN)]]);
  const settings = Layer.succeed(InstanceSettingsOutbound, {
    home: '/home',
    current: Effect.sync(() => stored(Object.fromEntries(tokens))),
    changes: Stream.empty,
    save: () => Effect.die('not used'),
  });
  return Effect.flatMap(AgentToolsInbound, (tools) => test(tools, tokens)).pipe(
    Effect.provide(
      AgentToolsInbound.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            fakeLayer(),
            settings,
            Layer.mock(AgentsInbound, {}),
            Layer.mock(IssuesInbound, {}),
            Layer.mock(MissionsInbound, {}),
            Layer.mock(PlanetsInbound, {}),
          ),
        ),
      ),
    ),
  );
};

describe('the agent tools use case (spec 073)', () => {
  it.effect('offers its tools', () =>
    run((tools) =>
      Effect.sync(() => {
        expect(tools.tools.map((tool) => tool.name)).toEqual([
          'list_planets',
          'create_issue',
          'list_issues',
          'send_on_mission',
          'planet_status',
          'read_issue',
          'update_issue',
          'start_issue',
        ]);
      }),
    ),
  );

  it.effect('lets in a tool token and refuses any other token', () =>
    run((tools) =>
      Effect.gen(function* () {
        expect(yield* tools.authorize(Redacted.make(TOKEN))).toBe(true);
        for (const other of ['', 'wrong', `${TOKEN}0`, TOKEN.slice(1)]) {
          expect(yield* tools.authorize(Redacted.make(other))).toBe(false);
        }
      }),
    ),
  );

  it.effect('reads the tool tokens at each request, so a revoked one is refused at once', () =>
    run((tools, tokens) =>
      Effect.gen(function* () {
        expect(yield* tools.authorize(Redacted.make(TOKEN))).toBe(true);
        tokens.delete('pocket-bridge');
        expect(yield* tools.authorize(Redacted.make(TOKEN))).toBe(false);
        tokens.set('pocket-bridge', Redacted.make('a-new-token'));
        expect(yield* tools.authorize(Redacted.make('a-new-token'))).toBe(true);
      }),
    ),
  );
});
