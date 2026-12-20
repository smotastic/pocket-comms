import { describe, expect, it } from '@effect/vitest';
import type { McpToolAnswer, McpToolDefinition } from '@smotastic/pocket-agent';
import * as Effect from 'effect/Effect';
import type { Schema } from 'effect';
import { FakeState, fakeLayer } from '../testing/fakes.js';
import { makeAgentTools } from './agent-tools.js';

const run = (
  test: (
    call: (name: string, input: Schema.Json) => Effect.Effect<McpToolAnswer>,
    state: FakeState['Service'],
    tools: ReadonlyArray<McpToolDefinition>,
  ) => Effect.Effect<void>,
) =>
  Effect.gen(function* () {
    const state = yield* FakeState;
    state.planets = [
      { name: 'app', path: '/work/app' },
      { name: 'notes', path: '/work/notes' },
      { name: 'site', path: '/work/site' },
    ];
    state.origins.set('site', 'gitea:owner/site.git');
    state.descriptions.set('owner/app', 'Phone web app');
    const tools = yield* makeAgentTools;
    const call = (name: string, input: Schema.Json) => {
      const tool = tools.find((candidate) => candidate.name === name);
      return tool === undefined ? Effect.die(`No tool ${name}`) : tool.call(input, false);
    };
    yield* test(call, state, tools);
  }).pipe(Effect.provide(fakeLayer()));

describe('the agent tools (spec 073)', () => {
  it.effect('offers list_planets, read-only, and create_issue, without approval', () =>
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
});
