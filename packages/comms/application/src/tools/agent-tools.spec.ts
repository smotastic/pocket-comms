import { describe, expect, it } from '@effect/vitest';
import type { McpToolAnswer, McpToolDefinition } from '@smotastic/pocket-agent';
import type { Lane, Mission } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Layer from 'effect/Layer';
import { TestClock } from 'effect/testing';
import type { Schema } from 'effect';
import type { AgentDto } from '../dto/agent.dto.js';
import type { MissionDto } from '../dto/mission.dto.js';
import type { PreflightDto } from '../dto/task.dto.js';
import {
  MissionRefusedError,
  MultiplexerUnavailableError,
  PlanetNotFoundError,
} from '../errors.js';
import { AgentsInbound } from '../ports/agents.inbound.port.js';
import { MissionsInbound } from '../ports/missions.inbound.port.js';
import { PlanetsInbound } from '../ports/planets.inbound.port.js';
import { fakeIssue, FakeState, fakeLayer } from '../testing/fakes.js';
import { makeAgentTools } from './agent-tools.js';

type Send = MissionsInbound['Service']['send'];

/** A mission as the fake missions answer a send: queued. */
const queued = (planet: string, number: number, lane: Lane) => ({
  id: `${planet}-${number}`,
  planet,
  issue: { number, title: `Issue ${number}`, url: `http://gitea.test/${planet}/${number}` },
  lane,
  state: 'queued' as const,
  sentAt: 0,
});

const run = (
  test: (
    call: (name: string, input: Schema.Json, approved?: boolean) => Effect.Effect<McpToolAnswer>,
    state: FakeState['Service'],
    tools: ReadonlyArray<McpToolDefinition>,
    missions: {
      /** The issues that went on a mission, in order, as `<planet>#<number> <lane>`. */
      readonly sent: Array<string>;
      /** What happens to a send before its mission is queued; nothing by default. */
      before: (
        planet: string,
        number: number,
      ) => Effect.Effect<unknown, Effect.Error<ReturnType<Send>>>;
    },
  ) => Effect.Effect<void>,
) => {
  const missions: Parameters<typeof test>[3] = { sent: [], before: () => Effect.void };
  const send: Send = (planet, number, lane) =>
    missions.before(planet, number).pipe(
      Effect.andThen(
        Effect.sync(() => {
          missions.sent.push(`${planet}#${number} ${lane}`);
          return queued(planet, number, lane);
        }),
      ),
    );
  return Effect.gen(function* () {
    const state = yield* FakeState;
    state.planets = [
      { name: 'app', path: '/work/app' },
      { name: 'notes', path: '/work/notes' },
      { name: 'site', path: '/work/site' },
    ];
    state.origins.set('site', 'gitea:owner/site.git');
    state.descriptions.set('owner/app', 'Phone web app');
    const tools = yield* makeAgentTools;
    const call = (name: string, input: Schema.Json, approved = false) => {
      const tool = tools.find((candidate) => candidate.name === name);
      return tool === undefined ? Effect.die(`No tool ${name}`) : tool.call(input, approved);
    };
    yield* test(call, state, tools, missions);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        fakeLayer(),
        Layer.mock(MissionsInbound, { send }),
        Layer.mock(AgentsInbound, {}),
        Layer.mock(PlanetsInbound, {}),
      ),
    ),
  );
};

describe('the agent tools (specs 073 and 074)', () => {
  it.effect('offers the tools, the reading ones read-only', () =>
    run((_call, _state, tools) =>
      Effect.sync(() => {
        expect(
          tools.map(({ name, readOnly, destructive, needsApproval }) => ({
            name,
            readOnly,
            destructive,
            needsApproval,
          })),
        ).toEqual([
          { name: 'list_planets', readOnly: true, destructive: false, needsApproval: false },
          { name: 'create_issue', readOnly: false, destructive: false, needsApproval: false },
          { name: 'list_issues', readOnly: true, destructive: false, needsApproval: false },
          { name: 'send_on_mission', readOnly: false, destructive: false, needsApproval: true },
          { name: 'planet_status', readOnly: true, destructive: false, needsApproval: false },
        ]);
      }),
    ),
  );

  it.effect('lists the planets on a forge with their descriptions, empty when there is none', () =>
    run((call) =>
      Effect.gen(function* () {
        expect(yield* call('list_planets', {})).toEqual({
          _tag: 'Result',
          output: {
            planets: [
              { name: 'app', description: 'Phone web app' },
              { name: 'site', description: '' },
            ],
          },
          isError: false,
        });
      }),
    ),
  );

  it.effect('lists a planet with an empty description when its forge does not answer', () =>
    run((call, state) =>
      Effect.gen(function* () {
        state.giteaFailure = 'Gitea is down.';
        expect(yield* call('list_planets', {})).toMatchObject({
          output: {
            planets: [
              { name: 'app', description: '' },
              { name: 'site', description: '' },
            ],
          },
          isError: false,
        });
      }),
    ),
  );

  it.effect("creates the issue on the planet's forge and answers its number and link", () =>
    run((call, state) =>
      Effect.gen(function* () {
        const answer = yield* call('create_issue', {
          planet: 'app',
          title: 'Capture ideas by voice',
          body: 'From the bridge agent.',
        });

        expect(answer).toEqual({
          _tag: 'Result',
          output: { number: 1, url: 'http://gitea.test/owner/app/issues/1' },
          isError: false,
        });
        expect(state.issues.get('owner/app')).toMatchObject([
          { number: 1, title: 'Capture ideas by voice', body: 'From the bridge agent.' },
        ]);
      }),
    ),
  );

  it.effect(
    'refuses an unknown planet, one without a forge and an empty title, and creates nothing',
    () =>
      run((call, state) =>
        Effect.gen(function* () {
          const inputs: ReadonlyArray<Schema.Json> = [
            { planet: 'nowhere', title: 'An idea', body: '' },
            { planet: 'notes', title: 'An idea', body: '' },
            { planet: 'app', title: '   ', body: '' },
            { planet: 'app', body: '' },
          ];
          const answers = yield* Effect.forEach(inputs, (input) => call('create_issue', input));

          expect(answers.map((answer) => answer._tag === 'Result' && answer.isError)).toEqual([
            true,
            true,
            true,
            true,
          ]);
          expect(answers[0]).toMatchObject({
            output: 'There is no planet nowhere. Call list_planets for their names.',
          });
          expect(answers[1]).toMatchObject({
            output: expect.stringContaining('notes has no forge Pocket Comms can reach.'),
          });
          expect(state.issues.size).toBe(0);
        }),
      ),
  );

  it.effect('answers a forge failure as a tool error with its reason', () =>
    run((call, state) =>
      Effect.gen(function* () {
        state.giteaFailure = 'Gitea is down.';
        expect(yield* call('create_issue', { planet: 'app', title: 'An idea', body: '' })).toEqual({
          _tag: 'Result',
          output: 'The forge cannot be reached: Gitea is down.',
          isError: true,
        });
      }),
    ),
  );

  it.effect("lists a planet's open issues with their lanes and missions, and no text (074)", () =>
    run((call, state) =>
      Effect.gen(function* () {
        const issue = (number: number) => ({
          number,
          title: `Issue ${number}`,
          url: `http://gitea.test/owner/app/issues/${number}`,
        });
        state.issues.set('owner/app', [
          fakeIssue({ number: 1, body: 'Private words.', labels: ['bug', 'mission:hop'] }),
          fakeIssue({ number: 2, labels: ['mission:hop', 'mission:full-flight'] }),
          fakeIssue({ number: 3 }),
          fakeIssue({ number: 4, pull: true }),
        ]);
        const mission = (number: number, planet: string, mission: Partial<Mission>): Mission => ({
          id: `${planet}-${number}`,
          planet,
          repository: { forge: 'gitea', host: 'gitea', owner: 'owner', name: planet },
          issue: issue(number),
          lane: 'hop',
          state: 'queued',
          sentAt: 1,
          ...mission,
        });
        state.missions = {
          seenAt: 0,
          missions: [
            mission(1, 'app', { state: 'aborted', finishedAt: 2 }),
            mission(2, 'app', { state: 'working' }),
            mission(3, 'site', {}),
          ],
        };

        expect(yield* call('list_issues', { planet: 'app' })).toEqual({
          _tag: 'Result',
          output: {
            issues: [
              { ...issue(1), lane: 'hop', mission: '' },
              { ...issue(2), lane: '', mission: 'working' },
              { ...issue(3), lane: '', mission: '' },
            ],
          },
          isError: false,
        });
      }),
    ),
  );

  it.effect('refuses to list the issues of an unknown planet, without a forge, or it fails', () =>
    run((call, state) =>
      Effect.gen(function* () {
        expect(yield* call('list_issues', { planet: 'nowhere' })).toEqual({
          _tag: 'Result',
          output: 'There is no planet nowhere. Call list_planets for their names.',
          isError: true,
        });
        expect(yield* call('list_issues', { planet: 'notes' })).toMatchObject({
          output: expect.stringContaining('notes has no forge Pocket Comms can reach.'),
          isError: true,
        });
        state.giteaFailure = 'Gitea is down.';
        expect(yield* call('list_issues', { planet: 'app' })).toEqual({
          _tag: 'Result',
          output: 'The forge cannot be reached: Gitea is down.',
          isError: true,
        });
      }),
    ),
  );
});

describe('send_on_mission (spec 074)', () => {
  const withIssues = (state: FakeState['Service']) => {
    state.issues.set('owner/app', [
      fakeIssue({ number: 7, title: 'Fix the header' }),
      fakeIssue({ number: 8, title: 'Add albums' }),
    ]);
    state.issues.set('owner/site', [fakeIssue({ number: 3, title: 'Move the docs' })]);
  };
  const three = {
    issues: [
      { planet: 'app', number: 7, lane: 'hop' },
      { planet: 'site', number: 3, lane: 'full-flight' },
      { planet: 'app', number: 8, lane: 'hop' },
    ],
  };

  it.effect('proposes every issue with its title and lane on one card, and sends nothing', () =>
    run((call, state, _tools, missions) =>
      Effect.gen(function* () {
        withIssues(state);
        expect(yield* call('send_on_mission', three)).toEqual({
          _tag: 'Proposal',
          proposal: {
            tool: 'send_on_mission',
            input: three,
            summary: [
              'Send 3 issues on a mission:',
              '- app #7 "Fix the header": hop',
              '- site #3 "Move the docs": full flight',
              '- app #8 "Add albums": hop',
            ].join('\n'),
          },
        });
        expect(yield* call('send_on_mission', { issues: [three.issues[0] ?? null] })).toMatchObject(
          {
            proposal: { summary: 'Send 1 issue on a mission:\n- app #7 "Fix the header": hop' },
          },
        );
        expect(missions.sent).toEqual([]);
      }),
    ),
  );

  it.effect('opens no card for a request that names a wrong issue, and says why', () =>
    run((call, state, _tools, missions) =>
      Effect.gen(function* () {
        withIssues(state);
        const issue = { planet: 'app', number: 7, lane: 'hop' };
        const cases: ReadonlyArray<readonly [ReadonlyArray<Schema.Json>, string]> = [
          [[], ''],
          [Array.from({ length: 11 }, (_, at) => ({ ...issue, number: at + 1 })), ''],
          [[issue, { ...issue, lane: 'full-flight' }], 'app #7 is named twice.'],
          [[{ ...issue, lane: 'orbit' }], ''],
          [[{ planet: 'app', number: 7 }], ''],
          [[{ ...issue, number: 0 }], ''],
          [[issue, { ...issue, planet: 'nowhere' }], 'There is no planet nowhere.'],
          [[{ ...issue, planet: 'notes' }], 'notes has no forge Pocket Comms can reach.'],
          [[{ ...issue, number: 99 }], 'app has no issue #99. Call list_issues for its issues.'],
        ];
        for (const [issues, reason] of cases) {
          expect(yield* call('send_on_mission', { issues })).toEqual({
            _tag: 'Result',
            output: expect.stringContaining(reason),
            isError: true,
          });
        }
        state.giteaFailure = 'Gitea is down.';
        expect(yield* call('send_on_mission', { issues: [issue] })).toEqual({
          _tag: 'Result',
          output: 'The forge cannot be reached: Gitea is down.',
          isError: true,
        });
        expect(missions.sent).toEqual([]);
      }),
    ),
  );

  it.effect('sends every issue in the given order once the owner approved', () =>
    run((call, state, _tools, missions) =>
      Effect.gen(function* () {
        withIssues(state);
        expect(yield* call('send_on_mission', three, true)).toEqual({
          _tag: 'Result',
          output: {
            issues: [
              { planet: 'app', number: 7, status: 'sent' },
              { planet: 'site', number: 3, status: 'sent' },
              { planet: 'app', number: 8, status: 'sent' },
            ],
          },
          isError: false,
        });
        expect(missions.sent).toEqual(['app#7 hop', 'site#3 full-flight', 'app#8 hop']);
      }),
    ),
  );

  it.effect('sends the others when one is refused, and says why', () =>
    run((call, state, _tools, missions) =>
      Effect.gen(function* () {
        withIssues(state);
        missions.before = (planet) =>
          planet === 'site'
            ? Effect.fail(new MissionRefusedError({ reason: '#3 is closed.' }))
            : Effect.void;
        expect(yield* call('send_on_mission', three, true)).toMatchObject({
          output: {
            issues: [
              { number: 7, status: 'sent' },
              { number: 3, status: 'not-sent', reason: '#3 is closed.' },
              { number: 8, status: 'sent' },
            ],
          },
          isError: false,
        });
        expect(missions.sent).toEqual(['app#7 hop', 'app#8 hop']);
      }),
    ),
  );

  it.effect('leaves an issue unconfirmed when its send breaks, and sends the others', () =>
    run((call, state, _tools, missions) =>
      Effect.gen(function* () {
        withIssues(state);
        missions.before = (planet) =>
          planet === 'site' ? Effect.die(new Error('A broken send')) : Effect.void;
        expect(yield* call('send_on_mission', three, true)).toMatchObject({
          output: {
            issues: [{ status: 'sent' }, { number: 3, status: 'unconfirmed' }, { status: 'sent' }],
            note: expect.stringContaining('list_issues'),
          },
          isError: false,
        });
      }),
    ),
  );

  it.effect('answers after 8 seconds and goes on with the sending', () =>
    run((call, state, _tools, missions) =>
      Effect.gen(function* () {
        withIssues(state);
        missions.before = (planet) =>
          planet === 'site' ? Effect.sleep('20 seconds') : Effect.void;
        const answer = yield* Effect.forkChild(call('send_on_mission', three, true));
        yield* TestClock.adjust('8 seconds');
        expect(yield* Fiber.join(answer)).toMatchObject({
          output: {
            issues: [
              { number: 7, status: 'sent' },
              { number: 3, status: 'unconfirmed' },
              { number: 8, status: 'unconfirmed' },
            ],
            note: expect.stringContaining('list_issues'),
          },
          isError: false,
        });
        expect(missions.sent).toEqual(['app#7 hop']);

        yield* TestClock.adjust('12 seconds');
        expect(missions.sent).toEqual(['app#7 hop', 'site#3 full-flight', 'app#8 hop']);
      }),
    ),
  );
});

describe('planet_status', () => {
  const mission = (number: number, more: Partial<MissionDto> = {}): MissionDto => ({
    ...queued('app', number, 'hop'),
    ...more,
  });
  const agent = (name: string | undefined, more: Partial<AgentDto> = {}): AgentDto => ({
    ref: name ?? 'pane-9',
    paneId: 'pane-9',
    name,
    kind: 'claude',
    format: 'claude',
    status: 'working',
    title: 'Private title',
    cwd: '/work/private',
    workspace: 'w1',
    planet: 'app',
    worktree: 'feat/private',
    changedAt: 1,
    needsYou: false,
    background: [],
    ...more,
  });
  const check = {
    check: 'ci-green' as const,
    passed: false,
    reason: 'The newest run on master failed.',
  };
  const preflight: PreflightDto = {
    result: 'no-go',
    checks: [check],
    autonomy: { chosen: 'missions', effective: 'manual' },
    deploy: { deploys: true, checks: [], apps: [] },
    checkedAt: 1,
  };
  const status = (
    planet: string,
    overview: AgentsInbound['Service']['overview'] = Effect.succeed({
      needsYou: [agent('asks', { status: 'blocked', needsYou: true })],
      groups: [
        { key: 'app', name: 'app', agents: [agent(undefined)] },
        { key: 'site', name: 'site', agents: [agent('other', { planet: 'site' })] },
      ],
    }),
  ) =>
    Effect.gen(function* () {
      const tools = yield* makeAgentTools;
      const tool = tools.find(({ name }) => name === 'planet_status');
      return yield* tool?.call({ planet }, false) ?? Effect.die('No tool planet_status');
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          fakeLayer(),
          Layer.mock(AgentsInbound, { overview }),
          Layer.mock(PlanetsInbound, {
            preflight: (name) =>
              name === 'app'
                ? Effect.succeed(preflight)
                : Effect.fail(new PlanetNotFoundError({ planet: name })),
          }),
          Layer.mock(MissionsInbound, {
            list: Effect.succeed({
              running: mission(1, {
                state: 'deploying',
                lane: 'full-flight',
                versions: ['app-v1.2.0'],
                outcome: 'Private outcome',
              }),
              queue: [mission(9, { planet: 'site' }), mission(2)],
              log: [
                mission(3, { state: 'rolled-back', finishedAt: 9, pausing: true }),
                mission(4, { state: 'deployed', finishedAt: 8 }),
                mission(5, { state: 'awaiting-deploy', finishedAt: 7 }),
                mission(6, { state: 'awaiting-deploy', finishedAt: 6, deployWith: 'app-5' }),
                mission(7, { planet: 'site', state: 'awaiting-deploy', finishedAt: 5 }),
              ],
              newCount: 0,
            }),
          }),
        ),
      ),
    );

  const missions = [
    {
      number: 1,
      title: 'Issue 1',
      lane: 'full-flight',
      state: 'deploying',
      needsOwner: false,
      versions: ['app-v1.2.0'],
    },
    { number: 2, title: 'Issue 2', lane: 'hop', state: 'queued', needsOwner: false, versions: [] },
    {
      number: 5,
      title: 'Issue 5',
      lane: 'hop',
      state: 'awaiting-deploy',
      needsOwner: true,
      versions: [],
    },
    {
      number: 3,
      title: 'Issue 3',
      lane: 'hop',
      state: 'rolled-back',
      needsOwner: true,
      versions: [],
    },
  ];
  const rest = {
    autonomy: { chosen: 'missions', effective: 'manual' },
    preflight: { result: 'no-go', deploys: true, checks: [check] },
  };

  it.effect("gives one planet's missions, agents and preflight, and nothing private", () =>
    Effect.gen(function* () {
      expect(yield* status('app')).toEqual({
        _tag: 'Result',
        output: {
          missions,
          agents: [
            { name: 'asks', status: 'blocked' },
            { name: 'pane-9', status: 'working' },
          ],
          ...rest,
        },
        isError: false,
      });
    }),
  );

  it.effect('leaves the agents out when the multiplexer does not answer', () =>
    Effect.gen(function* () {
      const down = Effect.fail(new MultiplexerUnavailableError({ reason: 'Herdr is down.' }));
      expect(yield* status('app', down)).toEqual({
        _tag: 'Result',
        output: { missions, ...rest },
        isError: false,
      });
    }),
  );

  it.effect('refuses an unknown planet', () =>
    Effect.gen(function* () {
      expect(yield* status('nowhere')).toEqual({
        _tag: 'Result',
        output: 'There is no planet nowhere. Call list_planets for their names.',
        isError: true,
      });
    }),
  );
});
