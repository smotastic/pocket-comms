import { afterEach, describe, expect, it, vi } from '@effect/vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  AgentToolsInbound,
  ForgeOutbound,
  PlanetsOutbound,
  RepositoriesOutbound,
  ActivityInbound,
  LogbookInbound,
  LogbookStoreError,
  AgentNotFoundError,
  AgentsInbound,
  BrainstormBusyError,
  BrainstormInbound,
  BrainstormNotSetUpError,
  BranchExistsError,
  ForgeNotReachableError,
  ForgeUnavailableError,
  MultiplexerRejectedError,
  MultiplexerUnavailableError,
  ImageNotFoundError,
  ImageNotSavedError,
  ImagesInbound,
  SpeechInbound,
  FlightArchiveInbound,
  MemoryCoreNotConfiguredError,
  MemoryCorePushError,
  TodoNotFoundError,
  NoteExistsError,
  NoteNotFoundError,
  GitHostRefusedError,
  MemoryCoreError,
  MemoryCoreMoveRefusedError,
  MemoryCoreSettingsStoreError,
  MemoryCoreSettingsInbound,
  InstanceSettingsInbound,
  HomeListenerInbound,
  AccessInbound,
  InstanceSettingsOutbound,
  LocalAccessOutbound,
  ServerLifecycleOutbound,
  RestartUnavailableError,
  MemoryInbound,
  InvestigationExistsError,
  TodosInbound,
  IssueChangedError,
  IssueClosedError,
  IssueNotFoundError,
  IssuesInbound,
  NoForgeError,
  NotAWorktreeError,
  RepositoryGitError,
  PlanetNotFoundError,
  SubagentNotFoundError,
  ProposalDecidedError,
  ProposalNotFoundError,
  PushInbound,
  ForgeNotSupportedError,
  PlanetExistsError,
  PlanetsInbound,
  MissionsInbound,
  MissionsOutbound,
  ModelSettingsOutbound,
  PiModelsOutbound,
  AutopilotInbound,
  MissionNotFoundError,
  MissionRefusedError,
  PlanetsStoreError,
  QuickRepliesInbound,
  ModelsInbound,
  UsageInbound,
  AgentBusyError,
  ConversationUnavailableError as UsageConversationUnavailableError,
  RepositoryNotFoundError,
  PullRequestsInbound,
  CurrentWorkInbound,
  PullRequestNotFoundError,
  InvalidPullRequestError,
  NoConversationError,
  QuestionNotWaitingError,
  QuickRepliesStoreError,
  TasksInbound,
  WorktreeHasChangesError,
  type CloseIssueInput,
  type ImplementIssueInput,
  type IssueListDto,
  type ActivityDto,
  type AgentDto,
  type CreateTaskInput,
  type OverviewDto,
  TaskStartsInbound,
  AgentNotReadyError,
  DeliveryUncertainError,
  NoTaskStartError,
  WorktreeBusyError,
  WorktreeNotFoundError,
} from '@pocket-comms/comms-application';
import { InvalidInputError } from '@pocket-comms/comms-domain';
import { TranscriberNotSetUp, TranscriberUnavailable } from '@smotastic/pocket-agent';
import { PushKeys, PushStoreError, PushSubscriptions } from '@smotastic/pocket-push';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import * as Stream from 'effect/Stream';
import { HttpRouter, HttpServer } from 'effect/http';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commsServerLayer } from './comms-api.layer.js';

const kirk: AgentDto = {
  ref: 'kirk',
  paneId: 'w1:p1',
  name: 'kirk',
  kind: 'claude',
  format: 'claude',
  status: 'blocked',
  title: 'Fix the build',
  cwd: '/work/app',
  workspace: 'feature',
  planet: 'app',
  worktree: 'feature',
  changedAt: 1_000,
  needsYou: true,
  background: [
    {
      id: 'toolu-ci',
      kind: 'shell',
      description: 'Wait for CI',
      startedAt: 900,
      inBackground: true,
    },
  ],
};
const overview: OverviewDto = { needsYou: [kirk], groups: [] };

const webDist = () => {
  const dir = mkdtempSync(join(tmpdir(), 'comms-web-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>pocket-comms</title>');
  writeFileSync(join(dir, 'assets', 'app.js'), 'console.log(1)');
  writeFileSync(join(dir, 'manifest.webmanifest'), '{"name":"pocket-comms"}');
  return dir;
};

let dispose: (() => Promise<void>) | undefined;
afterEach(async () => {
  await dispose?.();
  dispose = undefined;
});

/**
 * Access as the server decides it, on fake stores: the allowed login `smotastic@`, the port 4410,
 * the local access token `access-token`, and the login token `login-token`, which opens once.
 */
const accessLayer = AccessInbound.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.succeed(InstanceSettingsOutbound, {
        home: '/home/me',
        current: Effect.succeed({
          values: { allowedLogin: 'smotastic@' },
          secrets: {},
          unreadable: [],
          botTokens: {},
          unreadableBotTokens: [],
          buddyTokens: {},
          unreadableBuddyTokens: [],
          toolTokens: {},
          unreadableToolTokens: [],
          problem: undefined,
        }),
        changes: Stream.empty,
        save: () => Effect.die('not used'),
      }),
      Layer.effect(
        LocalAccessOutbound,
        Effect.sync(() => {
          const unused = new Set(['login-token']);
          return LocalAccessOutbound.of({
            newLoginToken: Effect.succeed('login-token'),
            redeem: (token) =>
              Effect.sync(() =>
                unused.delete(token) ? Option.some('session-cookie') : Option.none(),
              ),
            hasSession: (cookie) => Effect.succeed(cookie === 'session-cookie'),
            isAccessToken: (token) => Effect.succeed(token === 'access-token'),
          });
        }),
      ),
      Layer.succeed(ServerLifecycleOutbound, {
        port: 4410,
        canRestart: false,
        restart: Effect.void,
      }),
    ),
  ),
);

/** The whole server on a mock of the use cases; `call` sends the allowed login unless told not to. */
const serve = (
  inbound: Partial<AgentsInbound['Service']>,
  web?: string,
  tasks: Partial<TasksInbound['Service']> = {},
  issues: Partial<IssuesInbound['Service']> = {},
  brainstorm: Partial<BrainstormInbound['Service']> = {},
  images: Partial<ImagesInbound['Service']> = {},
  activity: Partial<ActivityInbound['Service']> = {},
  push: {
    readonly watch?: PushInbound['Service']['watch'];
    readonly keys?: Partial<PushKeys['Service']>;
    readonly subscriptions?: Partial<PushSubscriptions['Service']>;
  } = {},
  quickReplies: Partial<QuickRepliesInbound['Service']> = {},
  speech: Partial<SpeechInbound['Service']> = {},
  pullRequests: Partial<PullRequestsInbound['Service']> = {},
  taskStarts: Partial<TaskStartsInbound['Service']> = {},
  planets: Partial<PlanetsInbound['Service']> = {},
  missions: Partial<MissionsInbound['Service']> = {},
  autopilot: Partial<AutopilotInbound['Service']> = {},
  flightArchive: Partial<FlightArchiveInbound['Service']> = {},
  logbook: Partial<LogbookInbound['Service']> = {},
  models: Partial<ModelsInbound['Service']> = {},
  usage: Partial<UsageInbound['Service']> = {},
  todos: Partial<TodosInbound['Service']> = {},
  memory: Partial<MemoryInbound['Service']> = {},
  memoryCoreSettings: Partial<MemoryCoreSettingsInbound['Service']> = {},
  instanceSettings: Partial<InstanceSettingsInbound['Service']> = {},
  currentWork: Partial<CurrentWorkInbound['Service']> = {},
  homeListener: Partial<HomeListenerInbound['Service']> = {},
  agentTools: Partial<AgentToolsInbound['Service']> = {},
) => {
  const app = HttpRouter.toWebHandler(
    commsServerLayer({
      readiness: Effect.void,
      ...(web === undefined ? {} : { webDist: web }),
    }).pipe(
      Layer.provide(Layer.mock(AgentsInbound, inbound)),
      Layer.provide(Layer.mock(TasksInbound, tasks)),
      Layer.provide(Layer.mock(IssuesInbound, issues)),
      Layer.provide(Layer.mock(BrainstormInbound, brainstorm)),
      Layer.provide(Layer.mock(ImagesInbound, { sweep: Effect.void, ...images })),
      Layer.provide(Layer.mock(ActivityInbound, activity)),
      Layer.provide(Layer.mock(PushInbound, { watch: push.watch ?? Effect.never })),
      Layer.provide(Layer.mock(PushKeys, push.keys ?? {})),
      Layer.provide(Layer.mock(PushSubscriptions, push.subscriptions ?? {})),
      Layer.provide(Layer.mock(QuickRepliesInbound, quickReplies)),
      Layer.provide(Layer.mock(SpeechInbound, speech)),
      Layer.provide(Layer.mock(PullRequestsInbound, pullRequests)),
      Layer.provide(Layer.mock(TaskStartsInbound, taskStarts)),
      Layer.provide(Layer.mock(PlanetsInbound, planets)),
      Layer.provide(Layer.mock(MissionsInbound, missions)),
      Layer.provide(Layer.mock(AutopilotInbound, autopilot)),
      Layer.provide(Layer.mock(FlightArchiveInbound, flightArchive)),
      Layer.provide(Layer.mock(LogbookInbound, logbook)),
      // A pipe takes at most 20 steps; the ports of spec 048 go in one.
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(ModelsInbound, models),
          Layer.mock(UsageInbound, usage),
          Layer.mock(TodosInbound, todos),
          Layer.mock(MemoryInbound, memory),
          Layer.mock(MemoryCoreSettingsInbound, memoryCoreSettings),
          Layer.mock(InstanceSettingsInbound, instanceSettings),
          Layer.mock(CurrentWorkInbound, currentWork),
          Layer.mock(HomeListenerInbound, homeListener),
          Layer.succeed(AgentToolsInbound, {
            tools: [],
            authorize: () => Effect.succeed(false),
            ...agentTools,
          }),
          accessLayer,
        ),
      ),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  );
  dispose = app.dispose;
  return (
    path: string,
    init: RequestInit & { readonly login?: string | null; readonly host?: string } = {},
  ) => {
    const headers = new Headers(init.headers);
    if (init.login !== null) headers.set('tailscale-user-login', init.login ?? 'smotastic@github');
    // `tailscale serve` keeps the machine's tailnet name as the host.
    const host = init.host ?? (init.login === null ? 'localhost' : 'mini.tail5e6d.ts.net');
    headers.set('host', host);
    return app.handler(new Request(`http://${host}${path}`, { ...init, headers }));
  };
};

const json = (body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('the Tailscale identity check', () => {
  it('rejects a request without a login with a 403 problem', async () => {
    const call = serve({ overview: Effect.succeed(overview) });

    const response = await call('/api/v1/agents', { login: null });

    expect(response.status).toBe(403);
    expect(response.headers.get('content-type')).toContain('application/problem+json');
    expect(await response.json()).toMatchObject({
      status: 403,
      type: 'urn:pocket-comms:problem:login-not-allowed',
    });
  });

  it('rejects another login', async () => {
    const call = serve({ overview: Effect.succeed(overview) });

    expect((await call('/api/v1/agents', { login: 'someone@github' })).status).toBe(403);
  });

  it.each(['/health/live', '/health/ready', '/docs/openapi.json', '/', '/no/such/route'])(
    'guards %s too',
    async (path) => {
      const call = serve({}, webDist());

      expect((await call(path, { login: null })).status).toBe(403);
    },
  );

  it('lets the allowed login in', async () => {
    const call = serve({ overview: Effect.succeed(overview) });

    const response = await call('/api/v1/agents');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(overview);
  });
});

describe('access on the machine itself', () => {
  const local = { login: null, host: '127.0.0.1:4410' } as const;

  it('lets a program in with the local access token, and no other token', async () => {
    const call = serve({ overview: Effect.succeed(overview) });
    const withToken = (token: string) =>
      call('/api/v1/agents', { ...local, headers: { authorization: `Bearer ${token}` } });
    expect((await withToken('access-token')).status).toBe(200);
    expect((await withToken('wrong')).status).toBe(403);
  });

  it('refuses a request with neither a cookie nor a token', async () => {
    const call = serve({ overview: Effect.succeed(overview) });
    expect((await call('/api/v1/agents', local)).status).toBe(403);
  });

  it('turns a login link into a cookie once, and the cookie lets the browser in', async () => {
    const call = serve({ overview: Effect.succeed(overview) });
    const opened = await call('/login?token=login-token', local);
    expect(opened.status).toBe(303);
    expect(opened.headers.get('location')).toBe('/');
    const cookie = opened.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('comms_session=session-cookie');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');

    const again = await call('/login?token=login-token', local);
    expect(again.status).toBe(403);
    expect(await again.text()).toContain('pocket-comms open');

    const withCookie = { ...local, headers: { cookie: 'comms_session=session-cookie' } };
    expect((await call('/api/v1/agents', withCookie)).status).toBe(200);
  });

  it('refuses the cookie on another host name or from another origin (DNS rebinding)', async () => {
    const call = serve({ overview: Effect.succeed(overview) });
    const cookie = 'comms_session=session-cookie';
    const rebound = await call('/api/v1/agents', {
      login: null,
      host: 'evil.test:4410',
      headers: { cookie },
    });
    expect(rebound.status).toBe(403);
    const foreign = await call('/api/v1/agents', {
      ...local,
      headers: { cookie, origin: 'http://evil.test' },
    });
    expect(foreign.status).toBe(403);
  });

  it('refuses the local access token on a request that came through a proxy', async () => {
    const call = serve({ overview: Effect.succeed(overview) });
    const proxied = await call('/api/v1/agents', {
      ...local,
      headers: { authorization: 'Bearer access-token', 'x-forwarded-for': '100.64.0.7' },
    });
    expect(proxied.status).toBe(403);
  });

  it('refuses a Tailscale header on another host name (DNS rebinding)', async () => {
    const call = serve({ overview: Effect.succeed(overview) });
    expect((await call('/api/v1/agents', { host: 'evil.test:4410' })).status).toBe(403);
    expect((await call('/api/v1/agents', { host: '127.0.0.1:4410' })).status).toBe(403);
  });

  it('opens no login link through Tailscale', async () => {
    const call = serve({});
    expect((await call('/login?token=login-token', { host: 'mini.tail.ts.net' })).status).toBe(403);
  });

  it('makes a login link for a program with the local access token', async () => {
    const call = serve({});
    const response = await call('/api/v1/access/login-links', {
      ...local,
      method: 'POST',
      headers: { authorization: 'Bearer access-token' },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: 'http://127.0.0.1:4410/login?token=login-token' });
  });
});

describe('the agents API', () => {
  it('answers 503 while Herdr is away', async () => {
    const call = serve({
      overview: Effect.fail(new MultiplexerUnavailableError({ reason: 'connect ENOENT' })),
    });

    const response = await call('/api/v1/agents');

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:herdr-unavailable',
      detail: 'connect ENOENT',
    });
  });

  it('answers 404 for an unknown agent', async () => {
    const call = serve({ agent: (ref) => Effect.fail(new AgentNotFoundError({ ref })) });

    const response = await call('/api/v1/agents/nobody');

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:agent-not-found',
    });
  });

  it('addresses an agent by its pane id', async () => {
    const asked: Array<string> = [];
    const call = serve({
      agent: (ref) => {
        asked.push(ref);
        return Effect.succeed(kirk);
      },
    });

    expect((await call('/api/v1/agents/w1:p1')).status).toBe(200);
    expect(asked).toEqual(['w1:p1']);
  });

  it('returns the screen', async () => {
    const call = serve({ screen: () => Effect.succeed('\u001b[1mAllow?\u001b[0m') });

    expect(await (await call('/api/v1/agents/kirk/screen')).json()).toEqual({
      text: '\u001b[1mAllow?\u001b[0m',
    });
  });

  it('sends a prompt and answers 204', async () => {
    const sent: Array<[string, string]> = [];
    const call = serve({
      prompt: (ref, text) => Effect.sync(() => void sent.push([ref, text])),
    });

    const response = await call('/api/v1/agents/kirk/prompt', json({ text: 'Run the tests' }));

    expect(response.status).toBe(204);
    expect(sent).toEqual([['kirk', 'Run the tests']]);
  });

  it('answers 422 for a blank prompt', async () => {
    const call = serve({
      prompt: () =>
        Effect.fail(
          new InvalidInputError({ issues: [{ field: 'text', message: 'Write a message first.' }] }),
        ),
    });

    const response = await call('/api/v1/agents/kirk/prompt', json({ text: ' ' }));

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      errors: [{ field: 'text', message: 'Write a message first.' }],
    });
  });

  it('answers 422 for a key the app does not offer', async () => {
    const call = serve({ sendKeys: () => Effect.void });

    const response = await call('/api/v1/agents/kirk/keys', json({ keys: ['ctrl+d'] }));

    expect(response.status).toBe(422);
  });

  it('answers 409 when Herdr refuses the keys', async () => {
    const call = serve({
      sendKeys: (ref) =>
        Effect.fail(
          new MultiplexerRejectedError({ ref, code: 'agent_not_ready', message: 'Not ready' }),
        ),
    });

    const response = await call('/api/v1/agents/kirk/keys', json({ keys: ['1'] }));

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:agent-refused-input',
    });
  });

  it('types text into the agent', async () => {
    const typed: Array<[string, string]> = [];
    const call = serve({ type: (ref, text) => Effect.sync(() => void typed.push([ref, text])) });

    const response = await call('/api/v1/agents/kirk/text', json({ text: 'Use SQLite' }));

    expect(response.status).toBe(204);
    expect(typed).toEqual([['kirk', 'Use SQLite']]);
  });

  it('answers 422 for blank typed text', async () => {
    const call = serve({
      type: () =>
        Effect.fail(
          new InvalidInputError({ issues: [{ field: 'text', message: 'Write an answer first.' }] }),
        ),
    });

    const response = await call('/api/v1/agents/kirk/text', json({ text: ' ' }));

    expect(response.status).toBe(422);
  });

  it('answers 404 when typing into an unknown agent', async () => {
    const call = serve({
      type: (ref) => Effect.fail(new AgentNotFoundError({ ref })),
    });

    const response = await call('/api/v1/agents/spock/text', json({ text: 'hi' }));

    expect(response.status).toBe(404);
  });

  it('answers 422 for typed text over the limit', async () => {
    const call = serve({ type: () => Effect.void });

    const response = await call('/api/v1/agents/kirk/text', json({ text: 'x'.repeat(2_001) }));

    expect(response.status).toBe(422);
  });

  it("answers an agent's waiting question with the chosen options", async () => {
    const answered: Array<unknown> = [];
    const call = serve({
      answer: (ref, toolCall, answers, texts) =>
        Effect.sync(() => void answered.push([ref, toolCall, answers, texts])),
    });

    const response = await call(
      '/api/v1/agents/kirk/answer',
      json({ call: 'toolu-q', answers: [[3], [0, 2]] }),
    );

    expect(response.status).toBe(204);
    expect(answered).toEqual([['kirk', 'toolu-q', [[3], [0, 2]], []]]);
  });

  it("answers an agent's waiting question with the owner's own answers", async () => {
    const answered: Array<unknown> = [];
    const call = serve({
      answer: (ref, toolCall, answers, texts) =>
        Effect.sync(() => void answered.push([ref, toolCall, answers, texts])),
    });

    const response = await call(
      '/api/v1/agents/kirk/answer',
      json({ call: 'toolu-q', answers: [[], [1]], texts: ['Purple', ''] }),
    );

    expect(response.status).toBe(204);
    expect(answered).toEqual([['kirk', 'toolu-q', [[], [1]], ['Purple', '']]]);
  });

  it('answers 422 for an own answer longer than typed text may be, without asking the agent', async () => {
    const call = serve({ answer: () => Effect.die('not called') });

    const response = await call(
      '/api/v1/agents/kirk/answer',
      json({ call: 'q', answers: [[]], texts: ['x'.repeat(2_001)] }),
    );

    expect(response.status).toBe(422);
  });

  it('answers 409 when the question is no longer waiting', async () => {
    const call = serve({
      answer: (ref) =>
        Effect.fail(new QuestionNotWaitingError({ ref, reason: 'The agent is not waiting.' })),
    });

    const response = await call('/api/v1/agents/kirk/answer', json({ call: 'q', answers: [[0]] }));

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:question-not-waiting',
      detail: 'The agent is not waiting.',
    });
  });

  it('answers 422 for answers that do not fit the question', async () => {
    const call = serve({
      answer: () =>
        Effect.fail(
          new InvalidInputError({
            issues: [{ field: 'answers', message: 'Answer each of the 2 questions.' }],
          }),
        ),
    });

    const response = await call('/api/v1/agents/kirk/answer', json({ call: 'q', answers: [[0]] }));

    expect(response.status).toBe(422);
  });

  it.each([
    ['no questions', []],
    ['five questions', [[0], [0], [0], [0], [0]]],
    ['five options', [[0, 1, 2, 3, 4]]],
    ['a fraction', [[0.5]]],
  ])('answers 422 for %s without asking the agent', async (_, answers) => {
    const call = serve({ answer: () => Effect.die('not called') });

    const response = await call('/api/v1/agents/kirk/answer', json({ call: 'q', answers }));

    expect(response.status).toBe(422);
  });

  it("chooses Chat about this in an agent's waiting question", async () => {
    const chatted: Array<unknown> = [];
    const call = serve({
      chat: (ref, toolCall) => Effect.sync(() => void chatted.push([ref, toolCall])),
    });

    const response = await call('/api/v1/agents/kirk/chat', json({ call: 'toolu-q' }));

    expect(response.status).toBe(204);
    expect(chatted).toEqual([['kirk', 'toolu-q']]);
  });

  it('answers 409 when the question to chat about is no longer waiting', async () => {
    const call = serve({
      chat: (ref) =>
        Effect.fail(new QuestionNotWaitingError({ ref, reason: 'The agent is not waiting.' })),
    });

    const response = await call('/api/v1/agents/kirk/chat', json({ call: 'q' }));

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:question-not-waiting',
    });
  });

  it('answers 404 when answering an unknown agent', async () => {
    const call = serve({ answer: (ref) => Effect.fail(new AgentNotFoundError({ ref })) });

    const response = await call('/api/v1/agents/spock/answer', json({ call: 'q', answers: [[0]] }));

    expect(response.status).toBe(404);
  });

  it('marks an agent as seen', async () => {
    const seen: Array<string> = [];
    const call = serve({ markSeen: (ref) => Effect.sync(() => void seen.push(ref)) });

    expect((await call('/api/v1/agents/kirk/seen', { method: 'POST' })).status).toBe(204);
    expect(seen).toEqual(['kirk']);
  });

  it('closes an agent, without force unless asked', async () => {
    const closed: Array<[string, boolean]> = [];
    const call = serve({
      close: (ref, force) => Effect.sync(() => void closed.push([ref, force])),
    });

    expect((await call('/api/v1/agents/kirk/close', json({}))).status).toBe(204);
    expect((await call('/api/v1/agents/kirk/close', json({ force: true }))).status).toBe(204);
    expect(closed).toEqual([
      ['kirk', false],
      ['kirk', true],
    ]);
  });

  it.each([
    [new AgentNotFoundError({ ref: 'kirk' }), 404, 'agent-not-found'],
    [new NotAWorktreeError({ ref: 'kirk' }), 409, 'not-a-worktree'],
    [new WorktreeHasChangesError({ ref: 'kirk' }), 409, 'worktree-has-changes'],
    [new RepositoryGitError({ planet: 'app', reason: 'status failed' }), 409, 'planet-git-failed'],
    [
      new MultiplexerRejectedError({ ref: 'w2', code: 'c', message: 'm' }),
      409,
      'worktree-not-removed',
    ],
    [new MultiplexerUnavailableError({ reason: 'away' }), 503, 'herdr-unavailable'],
  ] as const)('maps a close failing with %s to %i', async (error, status, slug) => {
    const call = serve({ close: () => Effect.fail(error) });

    const response = await call('/api/v1/agents/kirk/close', json({}));

    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ type: `urn:pocket-comms:problem:${slug}` });
  });

  it('reads a subagent of an agent', async () => {
    const subagent = {
      id: 'a1',
      description: 'Review the diff',
      agentType: 'general-purpose',
      running: true,
      inBackground: true,
      entries: [],
      currentStep: 'Thinking…',
    };
    const call = serve({
      subagent: (ref, id) =>
        ref === 'kirk' && id === 'a1'
          ? Effect.succeed(subagent)
          : Effect.fail(new SubagentNotFoundError({ ref, subagent: id })),
    });

    const found = await call('/api/v1/agents/kirk/subagents/a1');
    const missing = await call('/api/v1/agents/kirk/subagents/b2');
    const refused = await call('/api/v1/agents/kirk/subagents/a1', { login: null });

    expect(found.status).toBe(200);
    expect(await found.json()).toEqual(subagent);
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as { type: string }).type).toContain('subagent-not-found');
    expect(refused.status).toBe(403);
  });

  it("streams a subagent's conversation as server-sent events", async () => {
    const event = {
      type: 'entries',
      reset: true,
      entries: [],
      currentStep: 'Thinking…',
    } as const;
    const call = serve({ subagentEvents: () => Effect.succeed(Stream.make(event)) });

    const response = await call('/api/v1/agents/kirk/subagents/a1/events');

    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const text = await response.text();
    expect(JSON.parse(text.slice(text.indexOf('data: ') + 6).split('\n')[0] ?? '')).toEqual(event);
  });

  it('streams the overview as server-sent events', async () => {
    const call = serve({
      overviewChanges: Stream.make({ _tag: 'Available', multiplexer: 'herdr', overview } as const),
    });

    const response = await call('/api/v1/events');

    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const text = await response.text();
    expect(text).toContain('data: ');
    expect(JSON.parse(text.slice(text.indexOf('data: ') + 6).split('\n')[0] ?? '')).toEqual({
      _tag: 'Available',
      multiplexer: 'herdr',
      overview,
    });
  });
});

describe('the tasks API', () => {
  const task = {
    planet: 'pocket-comms',
    task: 'Add a dark mode toggle',
    branch: 'feat/dark-mode-toggle',
  };
  const created = {
    workspace: 'wK',
    branch: 'feat/dark-mode-toggle',
    path: '/worktrees/feat-dark-mode-toggle',
    agent: undefined,
  };

  /** The server with only the planets use cases mocked. */
  const servePlanets = (planets: Partial<PlanetsInbound['Service']>) =>
    serve({}, undefined, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, planets);
  const serveMissions = (missions: Partial<MissionsInbound['Service']>) =>
    serve({}, undefined, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, missions);

  it('lists the planets', async () => {
    const call = servePlanets({
      list: Effect.succeed({ planets: [{ name: 'pocket-comms', open: true }] }),
    });

    const response = await call('/api/v1/planets');

    expect(await response.json()).toEqual({ planets: [{ name: 'pocket-comms', open: true }] });
  });

  it('lists the other repositories apart from the planets', async () => {
    const call = servePlanets({ others: Effect.succeed({ repositories: ['setup'] }) });

    const response = await call('/api/v1/other-repositories');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ repositories: ['setup'] });
  });

  it('answers 503 for the planets while Herdr is away', async () => {
    const call = servePlanets({
      list: Effect.fail(new MultiplexerUnavailableError({ reason: 'connect ENOENT' })),
    });

    expect((await call('/api/v1/planets')).status).toBe(503);
  });

  it('registers a planet and answers 204', async () => {
    const registered: Array<string> = [];
    const call = servePlanets({
      register: (name) => Effect.sync(() => void registered.push(name)),
    });

    const response = await call('/api/v1/planets', json({ name: 'setup' }));

    expect(response.status).toBe(204);
    expect(registered).toEqual(['setup']);
  });

  it.each([
    [new RepositoryNotFoundError({ name: 'nope' }), 404, 'repository-not-found'],
    [new PlanetExistsError({ planet: 'nope' }), 409, 'planet-exists'],
    [new PlanetsStoreError({ reason: 'disk full' }), 503, 'planets-unavailable'],
  ])('answers a refused registration with its problem', async (error, status, slug) => {
    const call = servePlanets({ register: () => Effect.fail(error) });

    const response = await call('/api/v1/planets', json({ name: 'nope' }));

    expect(response.status).toBe(status);
    expect((await response.json()).type).toContain(slug);
  });

  it("answers a planet's preflight, and 404 for one that is not a planet", async () => {
    const preflight = {
      result: 'no-go' as const,
      checks: [
        { check: 'forge' as const, passed: true, reason: "The repository is on the app's Gitea." },
        {
          check: 'ci-green' as const,
          passed: false,
          reason: 'No CI run on master has finished yet.',
        },
      ],
      autonomy: { chosen: 'manual' as const, effective: 'manual' as const },
      deploy: { deploys: false, checks: [], apps: [{ app: 'pocket-app', allowed: false }] },
      checkedAt: 5,
    };
    const call = servePlanets({
      preflight: (name) =>
        name === 'app'
          ? Effect.succeed(preflight)
          : Effect.fail(new PlanetNotFoundError({ planet: name })),
    });

    const response = await call('/api/v1/planets/app/preflight');

    expect(await response.json()).toEqual(preflight);
    expect((await call('/api/v1/planets/nope/preflight')).status).toBe(404);
  });

  it('keeps the merge gate of a planet without CI inside the server (spec 072)', async () => {
    const preflight = {
      result: 'go' as const,
      checks: [],
      autonomy: { chosen: 'missions' as const, effective: 'missions' as const },
      deploy: { deploys: false, checks: [], apps: [] },
      checkedAt: 5,
    };
    const call = servePlanets({
      preflight: () => Effect.succeed({ ...preflight, withoutCi: { verify: 'make check' } }),
    });

    expect(await (await call('/api/v1/planets/app/preflight')).json()).toEqual(preflight);
  });

  it("chooses a planet's autonomy level", async () => {
    const chosen: Array<string> = [];
    const call = servePlanets({
      choose: (name, level) => Effect.sync(() => void chosen.push(`${name} ${level}`)),
    });

    const response = await call('/api/v1/planets/app/autonomy', {
      ...json({ level: 'missions' }),
      method: 'PUT',
    });

    expect(response.status).toBe(204);
    expect(chosen).toEqual(['app missions']);
  });

  it('answers 409 when the forge of the planet is not supported (spec 041)', async () => {
    const call = servePlanets({
      choose: (planet) => Effect.fail(new ForgeNotSupportedError({ planet, host: 'github.com' })),
    });

    const response = await call('/api/v1/planets/app/autonomy', {
      ...json({ level: 'missions' }),
      method: 'PUT',
    });

    expect(response.status).toBe(409);
    const problem = await response.json();
    expect(problem.type).toContain('forge-not-supported');
    expect(problem.detail).toBe(
      'github.com is a forge Pocket Comms does not support, so app stays at manual.',
    );
  });

  const serveAutopilot = (autopilot: Partial<AutopilotInbound['Service']>) =>
    serve({}, undefined, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, autopilot);
  const autopilotView = {
    settings: { enabled: true, start: '23:00', end: '07:00', budget: 5 },
    open: false,
    planets: ['app'],
    night: {
      window: '2026-11-27',
      triaged: true,
      triage: [
        {
          planet: 'app',
          verdicts: [
            {
              number: 4,
              title: 'Wrong plural',
              url: 'http://gitea/4',
              verdict: 'hop' as const,
              reason: 'One string.',
            },
          ],
        },
      ],
      sent: [
        {
          id: '3f2a1c9e-8b7d-4e6f-9a0b-1c2d3e4f5a6b',
          planet: 'app',
          issue: { number: 4, title: 'Wrong plural', url: 'http://gitea/4' },
          state: 'deployed' as const,
        },
      ],
      stopped: 'two missions in a row failed.',
    },
  };

  it('reads Autopilot (spec 038)', async () => {
    const call = serveAutopilot({ view: Effect.succeed(autopilotView) });

    const response = await call('/api/v1/autopilot');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(autopilotView);
  });

  it('changes the Autopilot settings, and answers 422 for invalid ones (spec 038)', async () => {
    const kept: Array<unknown> = [];
    const call = serveAutopilot({
      update: (settings) =>
        settings.budget > 50
          ? Effect.fail(
              new InvalidInputError({ issues: [{ field: 'budget', message: 'Too many.' }] }),
            )
          : Effect.sync(() => {
              kept.push(settings);
              return { ...autopilotView, settings };
            }),
    });
    const settings = { enabled: false, start: '22:00', end: '06:00', budget: 2 };

    const changed = await call('/api/v1/autopilot/settings', { ...json(settings), method: 'PUT' });
    const refused = await call('/api/v1/autopilot/settings', {
      ...json({ ...settings, budget: 99 }),
      method: 'PUT',
    });

    expect(changed.status).toBe(200);
    expect(((await changed.json()) as { settings: unknown }).settings).toEqual(settings);
    expect(kept).toEqual([settings]);
    expect(refused.status).toBe(422);
  });

  it('chooses autopilot on a planet (spec 038)', async () => {
    const chosen: Array<string> = [];
    const call = servePlanets({
      choose: (name, level) => Effect.sync(() => void chosen.push(`${name} ${level}`)),
    });

    const response = await call('/api/v1/planets/app/autonomy', {
      ...json({ level: 'autopilot' }),
      method: 'PUT',
    });

    expect(response.status).toBe(204);
    expect(chosen).toEqual(['app autopilot']);
  });

  it('sends an issue on a mission, and answers 409 with the reason when it is refused', async () => {
    const mission = {
      id: '3f2a1c9e-8b7d-4e6f-9a0b-1c2d3e4f5a6b',
      planet: 'app',
      issue: { number: 7, title: 'Fix the header', url: 'http://gitea/7' },
      lane: 'hop' as const,
      state: 'queued' as const,
      sentAt: 1,
    };
    const call = serveMissions({
      send: (_planet, number) =>
        number === 7
          ? Effect.succeed(mission)
          : Effect.fail(new MissionRefusedError({ reason: '#8 is closed.' })),
    });

    const sent = await call('/api/v1/planets/app/issues/7/mission', json({ lane: 'hop' }));
    const refused = await call('/api/v1/planets/app/issues/8/mission', json({ lane: 'hop' }));

    expect(sent.status).toBe(201);
    expect(await sent.json()).toEqual(mission);
    expect(refused.status).toBe(409);
    expect((await refused.json()).detail).toBe('#8 is closed.');
  });

  it('sends a mission with its model, and answers 422 for a model not offered (spec 072)', async () => {
    const mission = {
      id: '3f2a1c9e-8b7d-4e6f-9a0b-1c2d3e4f5a6b',
      planet: 'app',
      issue: { number: 7, title: 'Fix the header', url: 'http://gitea/7' },
      lane: 'hop' as const,
      state: 'queued' as const,
      sentAt: 1,
      model: 'opus',
    };
    const models: Array<string | undefined> = [];
    const call = serveMissions({
      send: (_planet, _number, _lane, options) => {
        models.push(options?.model);
        return options?.model === 'opus'
          ? Effect.succeed(mission)
          : Effect.fail(
              new InvalidInputError({
                issues: [{ field: 'model', message: 'gpt-9 is not one of the models offered.' }],
              }),
            );
      },
    });

    const sent = await call(
      '/api/v1/planets/app/issues/7/mission',
      json({ lane: 'hop', model: 'opus' }),
    );
    const refused = await call(
      '/api/v1/planets/app/issues/7/mission',
      json({ lane: 'hop', model: 'gpt-9' }),
    );

    expect(sent.status).toBe(201);
    expect(await sent.json()).toEqual(mission);
    expect(refused.status).toBe(422);
    expect(models).toEqual(['opus', 'gpt-9']);
  });

  it("changes a queued mission's model: 200, 404, 409 and 422 (spec 072)", async () => {
    const id = '3f2a1c9e-8b7d-4e6f-9a0b-1c2d3e4f5a6b';
    const mission = {
      id,
      planet: 'app',
      issue: { number: 7, title: 'Fix the header', url: 'http://gitea/7' },
      lane: 'hop' as const,
      state: 'queued' as const,
      sentAt: 1,
      model: 'haiku',
    };
    const call = serveMissions({
      changeModel: (ref, model) => {
        if (ref !== id) return Effect.fail(new MissionNotFoundError({ id: ref }));
        if (model === 'started') {
          return Effect.fail(new MissionRefusedError({ reason: 'The mission has started.' }));
        }
        if (model === 'gpt-9') {
          return Effect.fail(
            new InvalidInputError({
              issues: [{ field: 'model', message: 'gpt-9 is not one of the models offered.' }],
            }),
          );
        }
        return Effect.succeed({ ...mission, model });
      },
    });
    const put = (to: string, model: string) =>
      call(`/api/v1/missions/${to}/model`, { ...json({ model }), method: 'PUT' });

    const changed = await put(id, 'haiku');
    const started = await put(id, 'started');

    expect(changed.status).toBe(200);
    expect(await changed.json()).toEqual(mission);
    expect(started.status).toBe(409);
    expect((await started.json()).detail).toBe('The mission has started.');
    expect((await put(id, 'gpt-9')).status).toBe(422);
    expect((await put('0b9f4c2e-5d2a-4c1e-9a52-3f7c1f0d1e6a', 'haiku')).status).toBe(404);
  });

  it('reorders the mission queue: 204, 409 when it changed and 422 for no ids', async () => {
    const id = '3f2a1c9e-8b7d-4e6f-9a0b-1c2d3e4f5a6b';
    const other = '0b9f4c2e-5d2a-4c1e-9a52-3f7c1f0d1e6a';
    const orders: Array<ReadonlyArray<string>> = [];
    const call = serveMissions({
      reorder: (ids) =>
        ids.length === 2
          ? Effect.sync(() => void orders.push(ids))
          : Effect.fail(new MissionRefusedError({ reason: 'The mission queue changed.' })),
    });
    const put = (missions: ReadonlyArray<string>) =>
      call('/api/v1/missions/queue', { ...json({ missions }), method: 'PUT' });

    expect((await put([other, id])).status).toBe(204);
    expect(orders).toEqual([[other, id]]);
    const changed = await put([id]);
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:mission-queue-changed',
      detail: 'The mission queue changed.',
    });
    expect((await put(['not an id'])).status).toBe(422);
  });

  it('names the failed master CI run of a mission that waits for the Deploy (spec 040)', async () => {
    const waiting = {
      id: '3f2a1c9e-8b7d-4e6f-9a0b-1c2d3e4f5a6b',
      planet: 'app',
      issue: { number: 7, title: 'Fix the header', url: 'http://gitea/7' },
      lane: 'hop' as const,
      state: 'awaiting-deploy' as const,
      sentAt: 1,
      finishedAt: 2,
      reason: 'master CI failed on c1.',
      ciRun: 'http://gitea/owner/app/actions/runs/1689',
    };
    const call = serveMissions({
      list: Effect.succeed({ queue: [], log: [waiting], newCount: 0 }),
    });

    expect(await (await call('/api/v1/missions')).json()).toEqual({
      queue: [],
      log: [waiting],
      newCount: 0,
    });
  });

  it('reads Mission Control and takes the owner and the agent requests', async () => {
    const asked: Array<string> = [];
    const call = serveMissions({
      list: Effect.succeed({ queue: [], log: [], newCount: 2 }),
      seen: () => Effect.sync(() => void asked.push('seen')),
      abort: (id) => Effect.sync(() => void asked.push(`abort ${id}`)),
      deploy: (id) => Effect.sync(() => void asked.push(`deploy ${id}`)),
      outcome: (agent, input) => Effect.sync(() => void asked.push(`${agent} ${input.result}`)),
    });
    const id = '3f2a1c9e-8b7d-4e6f-9a0b-1c2d3e4f5a6b';

    expect(await (await call('/api/v1/missions')).json()).toEqual({
      queue: [],
      log: [],
      newCount: 2,
    });
    expect((await call('/api/v1/missions/seen', { method: 'POST' })).status).toBe(204);
    expect((await call(`/api/v1/missions/${id}/abort`, { method: 'POST' })).status).toBe(204);
    expect((await call(`/api/v1/missions/${id}/deploy`, { method: 'POST' })).status).toBe(204);
    expect(
      (
        await call(
          '/api/v1/agents/fix-7/mission/outcome',
          json({ result: 'done', outcome: 'Fixed it.' }),
        )
      ).status,
    ).toBe(204);
    expect(asked).toEqual(['seen', `abort ${id}`, `deploy ${id}`, 'fix-7 done']);
  });

  it("sets a planet's allowed apps, and refuses a name that is no app (spec 037)", async () => {
    const allowed: Array<string> = [];
    const call = servePlanets({
      allowApps: (name, apps) =>
        name === 'app'
          ? Effect.sync(() => void allowed.push(`${name} ${apps.join(',')}`))
          : Effect.fail(new PlanetNotFoundError({ planet: name })),
    });
    const put = (planet: string, body: unknown) =>
      call(`/api/v1/planets/${planet}/apps`, { ...json(body), method: 'PUT' });

    expect((await put('app', { apps: ['pocket-app'] })).status).toBe(204);
    expect((await put('nope', { apps: [] })).status).toBe(404);
    expect((await put('app', { apps: ['../x'] })).status).toBe(422);
    expect(allowed).toEqual(['app pocket-app']);
  });

  it('refuses a Deploy on a planet that is not ready, and resumes a paused planet', async () => {
    const call = serveMissions({
      deploy: () => Effect.fail(new MissionRefusedError({ reason: 'app is no-go: CI is red.' })),
      resumePlanet: (planet) =>
        planet === 'app'
          ? Effect.void
          : Effect.fail(new MissionRefusedError({ reason: `${planet} is not paused.` })),
    });
    const id = '3f2a1c9e-8b7d-4e6f-9a0b-1c2d3e4f5a6b';

    const refused = await call(`/api/v1/missions/${id}/deploy`, { method: 'POST' });
    expect(refused.status).toBe(409);
    expect((await refused.json()).detail).toBe('app is no-go: CI is red.');
    expect((await call('/api/v1/planets/app/resume', { method: 'POST' })).status).toBe(204);
    const notPaused = await call('/api/v1/planets/lens/resume', { method: 'POST' });
    expect(notPaused.status).toBe(409);
    expect((await notPaused.json()).detail).toBe('lens is not paused.');
  });

  it('unregisters a planet, and answers 404 for one that is not a planet', async () => {
    const call = servePlanets({
      unregister: (name) =>
        name === 'setup' ? Effect.void : Effect.fail(new PlanetNotFoundError({ planet: name })),
    });

    expect((await call('/api/v1/planets/setup', { method: 'DELETE' })).status).toBe(204);
    expect((await call('/api/v1/planets/nope', { method: 'DELETE' })).status).toBe(404);
  });

  it('creates a task with an agent and answers 201', async () => {
    const asked: Array<CreateTaskInput> = [];
    const call = serve({}, undefined, {
      create: (input) =>
        Effect.sync(() => {
          asked.push(input);
          return {
            ...created,
            agent: { ref: 'feat-dark-mode-toggle', started: true, prompted: true, note: undefined },
          };
        }),
    });

    const response = await call('/api/v1/tasks', json({ ...task, agent: { kind: 'claude' } }));

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      ...created,
      agent: { ref: 'feat-dark-mode-toggle', started: true, prompted: true },
    });
    expect(asked).toEqual([{ ...task, agent: 'claude' }]);
  });

  it('creates a task without an agent', async () => {
    const asked: Array<CreateTaskInput> = [];
    const call = serve({}, undefined, {
      create: (input) => Effect.sync(() => (asked.push(input), created)),
    });

    expect((await call('/api/v1/tasks', json(task))).status).toBe(201);
    expect(asked).toEqual([{ ...task, agent: undefined }]);
  });

  it.each([
    { ...task, agent: { kind: 'codex' } },
    { ...task, branch: '' },
    { ...task, extra: true },
  ])('answers 422 for the request %j', async (body) => {
    const call = serve({}, undefined, { create: () => Effect.succeed(created) });

    expect((await call('/api/v1/tasks', json(body))).status).toBe(422);
  });

  it.each([
    [
      new InvalidInputError({ issues: [{ field: 'planet', message: 'Unknown.' }] }),
      422,
      'invalid-request',
    ],
    [new BranchExistsError({ branch: 'feat/x' }), 409, 'branch-exists'],
    [new RepositoryGitError({ planet: 'p', reason: 'fetch failed' }), 409, 'planet-git-failed'],
    [
      new MultiplexerRejectedError({ ref: 'feat/x', code: 'c', message: 'm' }),
      409,
      'worktree-refused',
    ],
    [new MultiplexerUnavailableError({ reason: 'away' }), 503, 'herdr-unavailable'],
  ] as const)('maps %s to %i', async (error, status, slug) => {
    const call = serve({}, undefined, { create: () => Effect.fail(error) });

    const response = await call('/api/v1/tasks', json(task));

    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ type: `urn:pocket-comms:problem:${slug}` });
  });

  it('rejects a request without the allowed login', async () => {
    const call = serve({}, undefined, { create: () => Effect.succeed(created) });

    expect((await call('/api/v1/tasks', { ...json(task), login: null })).status).toBe(403);
  });
});

describe('the issues API', () => {
  const listed: IssueListDto = {
    _tag: 'Listed',
    repository: {
      forge: 'gitea',
      owner: 'smotastic',
      name: 'pocket-comms',
      url: 'http://gitea.test/smotastic/pocket-comms',
    },
    issues: [
      {
        number: 8,
        title: 'feat: issue list',
        labels: ['enhancement'],
        updatedAt: 1_000,
        url: 'http://gitea.test/smotastic/pocket-comms/issues/8',
        branch: 'feat/8-issue-list',
        work: [
          {
            branch: 'feat/8-issue-list',
            agents: [{ ref: 'feat-8-issue-list', status: 'working' }],
            recovery: 'resume',
          },
        ],
        inProgress: true,
      },
    ],
  };
  const created = {
    workspace: 'wK',
    branch: 'feat/8-issue-list',
    path: '/worktrees/feat-8-issue-list',
    agent: { ref: 'feat-8-issue-list', started: true, prompted: true, note: undefined },
    markNote: undefined,
  };
  const issues = (inbound: Partial<IssuesInbound['Service']>) => serve({}, undefined, {}, inbound);

  it.each([
    listed,
    { _tag: 'NoForge', reason: 'No forge CLI on this machine has a login for git.example.' },
    { _tag: 'ForgeNotReachable', reason: 'tea has no login for localhost.' },
  ] as const)('lists the issues of a planet as %j', async (list) => {
    const asked: Array<string> = [];
    const call = issues({ issues: (planet) => Effect.sync(() => (asked.push(planet), list)) });

    const response = await call('/api/v1/planets/pocket-comms/issues');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(list);
    expect(asked).toEqual(['pocket-comms']);
  });

  it.each([
    [new PlanetNotFoundError({ planet: 'nope' }), 404, 'planet-not-found'],
    [
      new ForgeUnavailableError({ reason: 'Gitea refused the token (401).' }),
      503,
      'forge-unavailable',
    ],
  ] as const)('maps the list failure %s to %i', async (error, status, slug) => {
    const call = issues({ issues: () => Effect.fail(error) });

    const response = await call('/api/v1/planets/nope/issues');

    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ type: `urn:pocket-comms:problem:${slug}` });
  });

  it('implements an issue and answers 201', async () => {
    const asked: Array<ImplementIssueInput> = [];
    const call = issues({
      implement: (input) => Effect.sync(() => (asked.push(input), created)),
    });

    const response = await call(
      '/api/v1/planets/pocket-comms/issues/8/implement',
      json({ branch: 'feat/8-issue-list' }),
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      workspace: created.workspace,
      branch: created.branch,
      path: created.path,
      agent: { prompted: true },
    });
    expect(asked).toEqual([{ planet: 'pocket-comms', number: 8, branch: 'feat/8-issue-list' }]);
  });

  it('passes the additional information on', async () => {
    const asked: Array<ImplementIssueInput> = [];
    const call = issues({
      implement: (input) => Effect.sync(() => (asked.push(input), created)),
    });

    const response = await call(
      '/api/v1/planets/pocket-comms/issues/8/implement',
      json({
        branch: 'feat/8-issue-list',
        additionalInformation: 'Use the list.\n\nKeep it small.',
      }),
    );

    expect(response.status).toBe(201);
    expect(asked).toEqual([
      {
        planet: 'pocket-comms',
        number: 8,
        branch: 'feat/8-issue-list',
        additionalInformation: 'Use the list.\n\nKeep it small.',
      },
    ]);
  });

  it('passes the model on', async () => {
    const asked: Array<ImplementIssueInput> = [];
    const call = issues({
      implement: (input) => Effect.sync(() => (asked.push(input), created)),
    });

    const response = await call(
      '/api/v1/planets/pocket-comms/issues/8/implement',
      json({ branch: 'feat/8-issue-list', model: 'sonnet' }),
    );

    expect(response.status).toBe(201);
    expect(asked).toEqual([
      { planet: 'pocket-comms', number: 8, branch: 'feat/8-issue-list', model: 'sonnet' },
    ]);
  });

  it('says why a started issue was not marked in progress', async () => {
    const markNote = '#8 was not marked in progress: Gitea refused the token (403).';
    const call = issues({ implement: () => Effect.succeed({ ...created, markNote }) });

    const response = await call(
      '/api/v1/planets/pocket-comms/issues/8/implement',
      json({ branch: 'feat/8-issue-list' }),
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ branch: 'feat/8-issue-list', markNote });
  });

  it.each([
    ['/api/v1/planets/pocket-comms/issues/0/implement', { branch: 'feat/x' }],
    ['/api/v1/planets/pocket-comms/issues/x/implement', { branch: 'feat/x' }],
    ['/api/v1/planets/pocket-comms/issues/8/implement', { branch: '' }],
    ['/api/v1/planets/pocket-comms/issues/8/implement', { branch: 'feat/x', agent: 'pi' }],
    [
      '/api/v1/planets/pocket-comms/issues/8/implement',
      { branch: 'feat/x', additionalInformation: 'a'.repeat(4001) },
    ],
  ])('answers 422 for %s with %j', async (path, body) => {
    const call = issues({ implement: () => Effect.succeed(created) });

    expect((await call(path, json(body))).status).toBe(422);
  });

  it.each([
    [new PlanetNotFoundError({ planet: 'p' }), 404, 'planet-not-found'],
    [new IssueNotFoundError({ number: 8 }), 404, 'issue-not-found'],
    [new IssueClosedError({ number: 8 }), 409, 'issue-closed'],
    [new NoForgeError({ planet: 'p' }), 409, 'no-forge'],
    [new ForgeNotReachableError({}), 409, 'forge-not-reachable'],
    [new ForgeUnavailableError({ reason: 'away' }), 503, 'forge-unavailable'],
    [new BranchExistsError({ branch: 'feat/8-x' }), 409, 'branch-exists'],
    [
      new InvalidInputError({ issues: [{ field: 'branch', message: 'Bad.' }] }),
      422,
      'invalid-request',
    ],
    [new RepositoryGitError({ planet: 'p', reason: 'fetch failed' }), 409, 'planet-git-failed'],
    [
      new MultiplexerRejectedError({ ref: 'feat/x', code: 'c', message: 'm' }),
      409,
      'worktree-refused',
    ],
    [new MultiplexerUnavailableError({ reason: 'away' }), 503, 'herdr-unavailable'],
  ] as const)('maps the implement failure %s to %i', async (error, status, slug) => {
    const call = issues({ implement: () => Effect.fail(error) });

    const response = await call(
      '/api/v1/planets/pocket-comms/issues/8/implement',
      json({ branch: 'feat/8-x' }),
    );

    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ type: `urn:pocket-comms:problem:${slug}` });
  });

  it('closes an issue and answers 204', async () => {
    const asked: Array<CloseIssueInput> = [];
    const call = issues({ close: (input) => Effect.sync(() => void asked.push(input)) });

    const response = await call('/api/v1/planets/pocket-comms/issues/8/close', {
      method: 'POST',
    });

    expect(response.status).toBe(204);
    expect(asked).toEqual([{ planet: 'pocket-comms', number: 8 }]);
  });

  it('answers 422 for an issue number that is not one', async () => {
    const call = issues({ close: () => Effect.void });

    const response = await call('/api/v1/planets/pocket-comms/issues/0/close', {
      method: 'POST',
    });

    expect(response.status).toBe(422);
  });

  it.each([
    [new PlanetNotFoundError({ planet: 'p' }), 404, 'planet-not-found'],
    [new IssueNotFoundError({ number: 8 }), 404, 'issue-not-found'],
    [new NoForgeError({ planet: 'p' }), 409, 'no-forge'],
    [new ForgeNotReachableError({}), 409, 'forge-not-reachable'],
    [
      new ForgeUnavailableError({ reason: 'Gitea refused the token (403).' }),
      503,
      'forge-unavailable',
    ],
  ] as const)('maps the close failure %s to %i', async (error, status, slug) => {
    const call = issues({ close: () => Effect.fail(error) });

    const response = await call('/api/v1/planets/pocket-comms/issues/8/close', {
      method: 'POST',
    });

    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ type: `urn:pocket-comms:problem:${slug}` });
  });

  it('rejects a request without the allowed login', async () => {
    const call = issues({ issues: () => Effect.succeed(listed), close: () => Effect.void });

    expect((await call('/api/v1/planets/pocket-comms/issues', { login: null })).status).toBe(403);
    expect(
      (await call('/api/v1/planets/pocket-comms/issues/8/close', { method: 'POST', login: null }))
        .status,
    ).toBe(403);
  });
});

describe('the activity API', () => {
  const timeline: ActivityDto = {
    events: [
      {
        id: 'e1',
        at: 2_000,
        type: 'prompt',
        excerpt: 'Fix the build',
        images: 1,
        agent: {
          paneId: 'w1:p1',
          ref: 'kirk',
          name: 'kirk',
          workspace: 'feature',
          planet: 'app',
          worktree: 'feature',
        },
        live: true,
      },
      {
        id: 'e0',
        at: 1_000,
        type: 'gone',
        agent: {
          paneId: 'w3:p1',
          ref: 'w3:p1',
          name: undefined,
          workspace: 'notes',
          planet: undefined,
          worktree: undefined,
        },
        live: false,
      },
    ],
  };

  // A JSON body has no `undefined`: a name the agent has not goes over the wire as `null`.
  const wire = {
    events: [
      timeline.events[0],
      {
        ...timeline.events[1],
        agent: {
          paneId: 'w3:p1',
          ref: 'w3:p1',
          workspace: 'notes',
          name: null,
          planet: null,
          worktree: null,
        },
      },
    ],
  };

  it('answers the timeline', async () => {
    const call = serve({}, undefined, {}, {}, {}, {}, { activity: Effect.succeed(timeline) });

    const response = await call('/api/v1/activity');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(wire);
  });

  it('streams the timeline as server-sent events', async () => {
    const call = serve({}, undefined, {}, {}, {}, {}, { activityChanges: Stream.make(timeline) });

    const response = await call('/api/v1/activity/events');

    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const text = await response.text();
    expect(text).toContain('event: activity');
    // An event's data is plain JSON text, which leaves a missing name out.
    expect(JSON.parse(text.slice(text.indexOf('data: ') + 6).split('\n')[0] ?? '')).toEqual(
      JSON.parse(JSON.stringify(timeline)),
    );
  });

  it('rejects a request without the allowed login', async () => {
    const call = serve({}, undefined, {}, {}, {}, {}, { activity: Effect.succeed(timeline) });

    expect((await call('/api/v1/activity', { login: null })).status).toBe(403);
  });
});

describe('the brainstorm API', () => {
  const IMAGE = 'k5w3x7q2m4n6p3r2s4t6v5x2z4';

  const brainstorm = (inbound: Partial<BrainstormInbound['Service']>) =>
    serve({}, undefined, {}, {}, inbound);

  it('reads the brainstorm', async () => {
    const call = brainstorm({
      state: Effect.succeed({
        _tag: 'Ready',
        answering: false,
        seesImages: true,
        images: [{ id: IMAGE, number: 1, available: true }],
        voice: true,
      }),
    });

    const response = await call('/api/v1/brainstorm');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      _tag: 'Ready',
      answering: false,
      seesImages: true,
      images: [{ id: IMAGE, number: 1, available: true }],
      voice: true,
    });
  });

  it('follows the brainstorm after a number as server-sent events', async () => {
    const after: Array<number> = [];
    const call = brainstorm({
      events: (from) => {
        after.push(from);
        return Stream.make(
          { kind: 'entry', sequence: 4, entry: { kind: 'turnEnded' } } as const,
          { kind: 'delta', text: 'Nice' } as const,
        );
      },
    });

    const response = await call('/api/v1/brainstorm/events?after=3');
    const all = await call('/api/v1/brainstorm/events');

    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(await response.text()).toContain(
      'event: brainstorm\ndata: {"kind":"entry","sequence":4,"entry":{"kind":"turnEnded"}}\n\nevent: brainstorm\ndata: {"kind":"delta","text":"Nice"}',
    );
    await all.text();
    expect(after).toEqual([3, 0]);
    expect((await call('/api/v1/brainstorm/events?after=-1')).status).toBe(422);
  });

  it('reads the stored entries after a number once', async () => {
    const after: Array<number> = [];
    const call = brainstorm({
      entries: (from) => {
        after.push(from);
        return Effect.succeed([
          { sequence: 4, entry: { kind: 'said', id: 'e-4', at: 1, text: 'Hi', images: [] } },
          { sequence: 5, entry: { kind: 'turnEnded' } },
        ] as const);
      },
    });

    const response = await call('/api/v1/brainstorm/entries?after=3');
    const all = await call('/api/v1/brainstorm/entries');

    expect(response.status).toBe(200);
    // Each entry is JSON text, as the events stream carries it.
    expect(await response.json()).toEqual({
      entries: [
        {
          sequence: 4,
          entry: '{"kind":"said","id":"e-4","at":1,"text":"Hi","images":[]}',
        },
        { sequence: 5, entry: '{"kind":"turnEnded"}' },
      ],
    });
    expect(all.status).toBe(200);
    expect(after).toEqual([3, 0]);
    expect((await call('/api/v1/brainstorm/entries?after=-1')).status).toBe(422);
  });

  it('sends a message, decides on a proposal and starts a new brainstorm', async () => {
    const asked: Array<unknown> = [];
    const call = brainstorm({
      send: (text, imageIds) => Effect.sync(() => void asked.push(['send', text, imageIds])),
      decide: (id, decision) => Effect.sync(() => void asked.push(['decide', id, decision])),
      reset: () => Effect.sync(() => void asked.push(['reset'])),
    });

    const sent = await call('/api/v1/brainstorm/messages', json({ text: 'Idea' }));
    const withImages = await call(
      '/api/v1/brainstorm/messages',
      json({ text: '', imageIds: [IMAGE] }),
    );
    const decided = await call(
      '/api/v1/brainstorm/proposals/p-1/decision',
      json({ _tag: 'Create', issue: { planet: 'app', title: 'Dark mode', body: '' } }),
    );
    const reset = await call('/api/v1/brainstorm/reset', { method: 'POST' });

    expect([sent.status, withImages.status, decided.status, reset.status]).toEqual([
      204, 204, 204, 204,
    ]);
    expect(asked).toEqual([
      ['send', 'Idea', undefined],
      ['send', '', [IMAGE]],
      ['decide', 'p-1', { _tag: 'Create', issue: { planet: 'app', title: 'Dark mode', body: '' } }],
      ['reset'],
    ]);
  });

  it.each([
    [new BrainstormNotSetUpError({ reason: 'Set it.' }), 409, 'brainstorm-not-set-up'],
    [new BrainstormBusyError(), 409, 'brainstorm-busy'],
  ] as const)('maps the send failure %s to %i', async (error, status, slug) => {
    const call = brainstorm({ send: () => Effect.fail(error) });

    const response = await call('/api/v1/brainstorm/messages', json({ text: 'Idea' }));

    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ type: `urn:pocket-comms:problem:${slug}` });
  });

  it.each([
    [new ProposalNotFoundError({ id: 'p-1' }), 404, 'proposal-not-found'],
    [new ProposalDecidedError({ id: 'p-1' }), 409, 'proposal-decided'],
    [new BrainstormBusyError(), 409, 'brainstorm-busy'],
    [new NoForgeError({ planet: 'p' }), 409, 'no-forge'],
    [new ForgeNotReachableError({}), 409, 'forge-not-reachable'],
    [new ForgeUnavailableError({ reason: 'Gitea answered 500.' }), 503, 'forge-unavailable'],
    [new IssueChangedError({ number: 11 }), 409, 'issue-changed'],
    [new IssueNotFoundError({ number: 11 }), 404, 'issue-not-found'],
  ] as const)('maps the decision failure %s to %i', async (error, status, slug) => {
    const call = brainstorm({ decide: () => Effect.fail(error) });

    const response = await call(
      '/api/v1/brainstorm/proposals/p-1/decision',
      json({ _tag: 'Discard' }),
    );

    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ type: `urn:pocket-comms:problem:${slug}` });
  });

  it('refuses a proposal id that could be a path, and a request without the allowed login', async () => {
    const call = brainstorm({ decide: () => Effect.void, reset: () => Effect.void });

    expect(
      (await call('/api/v1/brainstorm/proposals/a..b/decision', json({ _tag: 'Discard' }))).status,
    ).toBe(422);
    expect((await call('/api/v1/brainstorm/reset', { method: 'POST', login: null })).status).toBe(
      403,
    );
  });
});

describe('the web app', () => {
  it('serves its files and the manifest', async () => {
    const call = serve({}, webDist());

    const script = await call('/assets/app.js');
    expect(script.status).toBe(200);
    expect(script.headers.get('content-type')).toContain('javascript');
    const manifest = await call('/manifest.webmanifest');
    expect(manifest.headers.get('content-type')).toContain('application/manifest+json');
  });

  it.each(['/', '/agents/kirk'])('answers %s with the app page', async (path) => {
    const call = serve({}, webDist());

    const response = await call(path);

    expect(response.status).toBe(200);
    expect(await response.text()).toContain('<title>pocket-comms</title>');
  });

  it.each(['/..%2Fsecret.txt', '/assets/..%2F..%2Fsecret.txt', '/../secret.txt'])(
    'never serves a file outside its folder, such as %s',
    async (path) => {
      const parent = mkdtempSync(join(tmpdir(), 'comms-parent-'));
      writeFileSync(join(parent, 'secret.txt'), 'the secret');
      const dist = join(parent, 'dist');
      mkdirSync(dist);
      writeFileSync(join(dist, 'index.html'), '<title>pocket-comms</title>');
      const call = serve({}, dist);

      const body = await (await call(path)).text();

      expect(body).not.toContain('the secret');
      expect(body).toContain('<title>pocket-comms</title>');
    },
  );

  // An installed app finds a new version only when the page, the service worker and the manifest
  // are read fresh, and the hashed assets never are (pocket-factory ADR 0023).
  const builtApp = () => {
    const dir = webDist();
    writeFileSync(join(dir, 'sw.js'), 'self.skipWaiting()');
    writeFileSync(join(dir, 'registerSW.js'), "navigator.serviceWorker.register('/sw.js')");
    writeFileSync(join(dir, 'assets', 'index-abc123.js'), 'console.log(2)');
    return dir;
  };

  it.each([
    '/',
    '/index.html',
    '/agents/kirk',
    '/sw.js',
    '/registerSW.js',
    '/manifest.webmanifest',
  ])('sends %s to be read fresh each time', async (path) => {
    const response = await serve({}, builtApp())(path);

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-cache');
  });

  it('sends the hashed assets to be kept for good', async () => {
    const response = await serve({}, builtApp())('/assets/index-abc123.js');

    expect(response.headers.get('cache-control')).toContain('immutable');
  });

  it('answers a missing asset with 404, never with the page kept for good', async () => {
    const response = await serve({}, builtApp())('/assets/index-gone99.js');

    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).not.toContain('immutable');
  });

  it('serves its files when the folder is given with a trailing slash', async () => {
    const call = serve({}, `${webDist()}/`);

    const script = await call('/assets/app.js');

    expect(await script.text()).toBe('console.log(1)');
  });
});

describe('the images routes (spec 014)', () => {
  const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
  const ID = 'k5w3x7q2m4n6p3r2s4t6v5x2z4';

  const upload = (bytes: Uint8Array) => ({
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: new Uint8Array(bytes),
  });

  it('keeps an uploaded image and answers its id with 201', async () => {
    let received: Uint8Array | undefined;
    const call = serve(
      {},
      undefined,
      {},
      {},
      {},
      {
        upload: (bytes) => {
          received = bytes;
          return Effect.succeed({ id: ID });
        },
      },
    );

    const response = await call('/api/v1/images', upload(PNG));

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: ID });
    expect(Array.from(received ?? [])).toEqual(Array.from(PNG));
  });

  it('answers a validation problem for an image the use case refuses', async () => {
    const call = serve(
      {},
      undefined,
      {},
      {},
      {},
      {
        upload: () =>
          Effect.fail(
            new InvalidInputError({
              issues: [{ field: 'file', message: 'Only JPEG and PNG images can be attached.' }],
            }),
          ),
      },
    );

    const response = await call('/api/v1/images', upload(new TextEncoder().encode('text')));

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:invalid-request',
    });
  });

  it('sweeps the old images when the server starts', async () => {
    let sweeps = 0;
    const call = serve(
      {},
      undefined,
      {},
      {},
      {},
      {
        sweep: Effect.sync(() => {
          sweeps += 1;
        }),
      },
    );

    await call('/health/live');

    // The sweep runs in a fiber of its own, next to the requests.
    await vi.waitFor(() => expect(sweeps).toBe(1));
  });

  it('answers 503 when the image cannot be kept', async () => {
    const call = serve(
      {},
      undefined,
      {},
      {},
      {},
      {
        upload: () => Effect.fail(new ImageNotSavedError({ reason: 'No space left on device' })),
      },
    );

    const response = await call('/api/v1/images', upload(PNG));

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:image-not-saved',
      detail: 'No space left on device',
    });
  });

  it('serves an image with its own content type', async () => {
    const call = serve(
      {},
      undefined,
      {},
      {},
      {},
      {
        read: (id) =>
          id === ID ? Effect.succeed({ kind: 'png', bytes: PNG }) : Effect.die('unexpected id'),
      },
    );

    const response = await call(`/api/v1/images/${ID}`);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
  });

  it('answers 404 for an unknown image', async () => {
    const call = serve(
      {},
      undefined,
      {},
      {},
      {},
      {
        read: (id) => Effect.fail(new ImageNotFoundError({ id })),
      },
    );

    const response = await call(`/api/v1/images/${ID}`);

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:image-not-found',
    });
  });

  it('rejects a request without the login with 403', async () => {
    const call = serve({}, undefined, {}, {}, {}, { read: () => Effect.die('not reached') });

    const response = await call(`/api/v1/images/${ID}`, { login: null });

    expect(response.status).toBe(403);
  });

  it('sends a prompt with its images', async () => {
    let sent: unknown;
    const call = serve({
      prompt: (ref, text, imageIds) => {
        sent = { ref, text, imageIds };
        return Effect.void;
      },
    });

    const response = await call('/api/v1/agents/kirk/prompt', json({ text: '', imageIds: [ID] }));

    expect(response.status).toBe(204);
    expect(sent).toEqual({ ref: 'kirk', text: '', imageIds: [ID] });
  });

  it('refuses more than five images in a prompt', async () => {
    const call = serve({ prompt: () => Effect.die('not reached') });

    const response = await call(
      '/api/v1/agents/kirk/prompt',
      json({ text: 'hi', imageIds: Array.from({ length: 6 }, () => ID) }),
    );

    expect(response.status).toBe(422);
  });
});

describe('the push routes', () => {
  const subscription = {
    endpoint: 'https://web.push.apple.com/QGuQyavXutnMH',
    expirationTime: null,
    keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA', auth: 'tBHItJI5svbpez7KI4CCXg' },
  };
  // The routes are `@smotastic/pocket-push`'s endpoints over the push ports.
  const pushOnly = (push: Parameters<typeof serve>[7]) =>
    serve({}, undefined, {}, {}, {}, {}, {}, push);

  it("answers the server's public key", async () => {
    const call = pushOnly({ keys: { publicKey: Effect.succeed('BKey') } });

    const response = await call('/api/v1/push/key');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ publicKey: 'BKey' });
  });

  it('subscribes a device as the browser sends it, and unsubscribes it', async () => {
    const subscribed: Array<unknown> = [];
    const unsubscribed: Array<string> = [];
    const call = pushOnly({
      subscriptions: {
        save: (device) => Effect.sync(() => void subscribed.push(device)),
        remove: (endpoint) => Effect.sync(() => void unsubscribed.push(endpoint)),
      },
    });

    const created = await call('/api/v1/push/subscriptions', json(subscription));
    const removed = await call(
      '/api/v1/push/subscriptions/remove',
      json({ endpoint: subscription.endpoint }),
    );

    expect([created.status, removed.status]).toEqual([204, 204]);
    // The server keeps what a push needs; the browser's expiry is not part of it.
    expect(subscribed).toEqual([{ endpoint: subscription.endpoint, keys: subscription.keys }]);
    expect(unsubscribed).toEqual([subscription.endpoint]);
  });

  it('answers 422 for an endpoint that is not https', async () => {
    const call = pushOnly({ subscriptions: { save: () => Effect.void } });

    const response = await call(
      '/api/v1/push/subscriptions',
      json({ ...subscription, endpoint: 'http://web.push.apple.com/x' }),
    );

    expect(response.status).toBe(422);
  });

  it('answers 503 when the devices cannot be kept', async () => {
    const call = pushOnly({
      keys: { publicKey: Effect.fail(new PushStoreError({ reason: 'EACCES' })) },
      subscriptions: { save: () => Effect.fail(new PushStoreError({ reason: 'EACCES' })) },
    });

    const key = await call('/api/v1/push/key');
    const subscribed = await call('/api/v1/push/subscriptions', json(subscription));

    expect([key.status, subscribed.status]).toEqual([503, 503]);
    expect(await key.json()).toMatchObject({
      type: 'urn:pocket-push:problem:unavailable',
    });
  });

  it('rejects a request without the allowed login', async () => {
    const call = pushOnly({ keys: { publicKey: Effect.succeed('BKey') } });

    const response = await call('/api/v1/push/key', { login: null });

    expect(response.status).toBe(403);
  });

  it('watches the agents for as long as the server runs', async () => {
    let watching = false;
    const call = pushOnly({
      watch: Effect.sync(() => {
        watching = true;
      }).pipe(Effect.andThen(Effect.never)),
    });

    await call('/health/live');

    await vi.waitFor(() => expect(watching).toBe(true));
  });
});

describe('the quick replies routes', () => {
  const repliesOnly = (quickReplies: Partial<QuickRepliesInbound['Service']>) =>
    serve({}, undefined, {}, {}, {}, {}, {}, {}, quickReplies);
  const put = (body: unknown) => ({ ...json(body), method: 'PUT' });

  it("answers the owner's quick replies", async () => {
    const call = repliesOnly({ list: Effect.succeed({ replies: ['Go ahead'] }) });

    const response = await call('/api/v1/quick-replies');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ replies: ['Go ahead'] });
  });

  it('replaces the quick replies and answers the saved list', async () => {
    const asked: Array<ReadonlyArray<string>> = [];
    const call = repliesOnly({
      replace: (replies) =>
        Effect.sync(() => (asked.push(replies), { replies: replies.map((reply) => reply.trim()) })),
    });

    const response = await call(
      '/api/v1/quick-replies',
      put({ replies: [' Run the tests first'] }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ replies: ['Run the tests first'] });
    expect(asked).toEqual([[' Run the tests first']]);
  });

  it('answers 422 for a list that breaks a rule', async () => {
    const call = repliesOnly({
      replace: () =>
        Effect.fail(
          new InvalidInputError({
            issues: [{ field: 'replies', message: 'Reply 2 is the same as reply 1.' }],
          }),
        ),
    });

    const response = await call('/api/v1/quick-replies', put({ replies: ['Go', 'Go'] }));

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      errors: [{ field: 'replies', message: 'Reply 2 is the same as reply 1.' }],
    });
  });

  it('answers 422 for more than 20 replies before asking the use case', async () => {
    const call = repliesOnly({ replace: () => Effect.die('not called') });

    const response = await call(
      '/api/v1/quick-replies',
      put({ replies: Array.from({ length: 21 }, (_, index) => `Reply ${index}`) }),
    );

    expect(response.status).toBe(422);
  });

  it('answers 503 when the quick replies cannot be kept', async () => {
    const call = repliesOnly({
      list: Effect.fail(new QuickRepliesStoreError({ reason: 'not readable' })),
    });

    const response = await call('/api/v1/quick-replies');

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:quick-replies-unavailable',
    });
  });
});

describe('the flight archive API', () => {
  const flightArchive = (inbound: Partial<FlightArchiveInbound['Service']>) =>
    serve({}, undefined, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, inbound);

  it("answers the git URL of the instance's flight archive", async () => {
    const call = flightArchive({
      read: Effect.succeed({ url: 'http://localhost:3000/smotastic/flight-archive.git' }),
    });

    const response = await call('/api/v1/flight-archive');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      url: 'http://localhost:3000/smotastic/flight-archive.git',
    });
  });

  it('answers a null URL when the instance names no flight archive', async () => {
    const call = flightArchive({ read: Effect.succeed({ url: null }) });

    const response = await call('/api/v1/flight-archive');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: null });
  });

  it('refuses a request without the allowed login', async () => {
    const call = flightArchive({ read: Effect.succeed({ url: null }) });

    expect((await call('/api/v1/flight-archive', { login: null })).status).toBe(403);
  });
});

describe('the logbook API', () => {
  const logbook = (inbound: Partial<LogbookInbound['Service']>) =>
    serve({}, undefined, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, inbound);
  const entry = {
    id: 'e1',
    seq: 7,
    at: 1_000,
    kind: 'missions' as const,
    type: 'state',
    planet: 'pocket-lens',
    text: 'Mission #7 Fix the header: working → pull request.',
  };

  it('answers a page filtered by planet, kind and place', async () => {
    const page = vi.fn((_input: unknown) =>
      Effect.succeed({ setUp: true, entries: [entry], next: 7 }),
    );
    const call = logbook({ page });

    const response = await call('/api/v1/logbook?planet=pocket-lens&kind=missions&before=12');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ setUp: true, entries: [entry], next: 7 });
    expect(page).toHaveBeenCalledWith({ planet: 'pocket-lens', kind: 'missions', before: 12 });
  });

  it('refuses an unknown kind', async () => {
    const call = logbook({
      page: () => Effect.succeed({ setUp: true, entries: [], next: undefined }),
    });

    expect((await call('/api/v1/logbook?kind=history')).status).toBe(422);
  });

  it('answers 503 when the logbook cannot be read', async () => {
    const call = logbook({
      page: () => Effect.fail(new LogbookStoreError({ reason: 'The database is down.' })),
    });

    const response = await call('/api/v1/logbook');

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:logbook-unavailable',
    });
  });
});

describe('the speech API', () => {
  const WEBM = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2]);

  const speech = (inbound: Partial<SpeechInbound['Service']>) =>
    serve({}, undefined, {}, {}, {}, {}, {}, {}, {}, inbound);

  const voiceMessage = (bytes: Uint8Array) => ({
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: new Uint8Array(bytes),
  });

  it('answers the words of a voice message', async () => {
    let received: Uint8Array | undefined;
    const call = speech({
      transcribe: (bytes) => {
        received = bytes;
        return Effect.succeed({ text: 'Idea: dark mode for pocket-home' });
      },
    });

    const response = await call('/api/v1/speech/transcriptions', voiceMessage(WEBM));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: 'Idea: dark mode for pocket-home' });
    expect(Array.from(received ?? [])).toEqual(Array.from(WEBM));
  });

  it('answers a validation problem for a voice message the use case refuses', async () => {
    const call = speech({
      transcribe: () =>
        Effect.fail(
          new InvalidInputError({
            issues: [{ field: 'file', message: 'Only audio can be transcribed.' }],
          }),
        ),
    });

    const response = await call(
      '/api/v1/speech/transcriptions',
      voiceMessage(new TextEncoder().encode('text')),
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:invalid-request',
    });
  });

  it('answers 503 when the server has no speech service', async () => {
    const call = speech({ transcribe: () => Effect.fail(new TranscriberNotSetUp()) });

    const response = await call('/api/v1/speech/transcriptions', voiceMessage(WEBM));

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:speech-not-set-up',
    });
  });

  it("answers 503 with the service's failure", async () => {
    const call = speech({
      transcribe: () =>
        Effect.fail(
          new TranscriberUnavailable({ reason: 'The speech service did not answer in time.' }),
        ),
    });

    const response = await call('/api/v1/speech/transcriptions', voiceMessage(WEBM));

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:speech-unavailable',
      detail: 'The speech service did not answer in time.',
    });
  });

  it('says whether transcription is set up', async () => {
    const call = speech({ available: Effect.succeed(true) });

    const response = await call('/api/v1/speech');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ available: true });
  });

  it('refuses the setting without the allowed login', async () => {
    const call = speech({ available: Effect.succeed(true) });

    expect((await call('/api/v1/speech', { login: null })).status).toBe(403);
  });

  it('refuses a request without the allowed login', async () => {
    const call = speech({ transcribe: () => Effect.succeed({ text: 'no' }) });

    const response = await call('/api/v1/speech/transcriptions', {
      ...voiceMessage(WEBM),
      login: null,
    });

    expect(response.status).toBe(403);
  });
});

describe('the current work route', () => {
  const only = (currentWork: Partial<CurrentWorkInbound['Service']>) =>
    serve(
      {},
      undefined,
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      currentWork,
    );
  const work = {
    issue: {
      number: 251,
      url: 'http://localhost:3000/smotastic/pocket-comms/issues/251',
      source: 'branch' as const,
      title: 'PRs in Herdr',
    },
    pullRequests: [
      {
        forge: 'gitea' as const,
        owner: 'smotastic',
        name: 'pocket-comms',
        number: 252,
        url: 'http://localhost:3000/smotastic/pocket-comms/pulls/252',
        title: 'feat(comms-herdr): show the current work',
        state: 'open' as const,
      },
    ],
  };

  it("answers an agent's issue and pull requests", async () => {
    const asked: Array<string> = [];
    const call = only({ find: (ref) => Effect.sync(() => (asked.push(ref), work)) });

    const response = await call('/api/v1/agents/kirk/work');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(work);
    expect(asked).toEqual(['kirk']);
  });

  it('answers an agent without an issue without one', async () => {
    const call = only({ find: () => Effect.succeed({ pullRequests: [] }) });

    expect(await (await call('/api/v1/agents/kirk/work')).json()).toEqual({ pullRequests: [] });
  });

  it('refuses an unknown agent with 404', async () => {
    const call = only({ find: (ref) => Effect.fail(new AgentNotFoundError({ ref })) });

    expect((await call('/api/v1/agents/nobody/work')).status).toBe(404);
  });
});

describe('the pull requests routes', () => {
  const only = (pullRequests: Partial<PullRequestsInbound['Service']>) =>
    serve({}, undefined, {}, {}, {}, {}, {}, {}, {}, {}, pullRequests);
  const attached = {
    owner: 'smotastic',
    name: 'pocket-comms',
    number: 99,
    url: 'http://localhost:3000/smotastic/pocket-comms/pulls/99',
    title: 'feat(comms): attach pull requests',
    state: 'open' as const,
  };

  it('attaches a pull request by its page or by its repository and number', async () => {
    const asked: Array<unknown> = [];
    const call = only({
      attach: (ref, input) => Effect.sync(() => (asked.push([ref, input]), attached)),
    });

    const byUrl = await call('/api/v1/agents/w6N%3Ap1/pull-requests', json({ url: attached.url }));
    const byNumber = await call(
      '/api/v1/agents/kirk/pull-requests',
      json({ repository: 'smotastic/pocket-comms', number: 99 }),
    );

    expect(byUrl.status).toBe(200);
    expect(await byUrl.json()).toEqual(attached);
    expect(byNumber.status).toBe(200);
    expect(asked).toEqual([
      ['w6N:p1', { url: attached.url }],
      ['kirk', { repository: 'smotastic/pocket-comms', number: 99 }],
    ]);
  });

  it('answers 422 for another host, 404 for a missing pull request and 409 without a conversation', async () => {
    const failing = (error: unknown) =>
      only({ attach: () => Effect.fail(error as never) })(
        '/api/v1/agents/kirk/pull-requests',
        json({ url: 'x' }),
      );

    const other = await failing(
      new InvalidPullRequestError({
        reason: "Only pull requests on this app's Gitea can be attached.",
      }),
    );
    const missing = await failing(
      new PullRequestNotFoundError({ owner: 'smotastic', name: 'pocket-comms', number: 9 }),
    );
    const none = await failing(new NoConversationError({ ref: 'kirk' }));

    expect(other.status).toBe(422);
    expect(await other.json()).toMatchObject({
      errors: [
        { field: 'url', message: "Only pull requests on this app's Gitea can be attached." },
      ],
    });
    expect(missing.status).toBe(404);
    expect(none.status).toBe(409);
  });

  it('answers 422 for a body that names no pull request, before asking the use case', async () => {
    const call = only({ attach: () => Effect.die('not called') });

    const response = await call('/api/v1/agents/kirk/pull-requests', json({ number: 0 }));

    expect(response.status).toBe(422);
  });

  it('lists, removes and reads the changes of a pull request', async () => {
    const removed: Array<unknown> = [];
    const call = only({
      list: () => Effect.succeed([attached]),
      remove: (ref, pullRequest) => Effect.sync(() => void removed.push([ref, pullRequest])),
      changes: () =>
        Effect.succeed({
          pullRequest: attached,
          tooLarge: false,
          files: [
            {
              path: 'a.ts',
              kind: 'modified' as const,
              additions: 1,
              deletions: 0,
              shown: {
                kind: 'hunks' as const,
                hunks: [
                  {
                    header: '@@ -1 +1,2 @@',
                    lines: [{ kind: 'added' as const, text: 'b', new: 2 }],
                  },
                ],
              },
            },
          ],
        }),
    });

    const list = await call('/api/v1/agents/kirk/pull-requests');
    const remove = await call('/api/v1/agents/kirk/pull-requests/smotastic/pocket-comms/99', {
      method: 'DELETE',
    });
    const changes = await call(
      '/api/v1/agents/kirk/pull-requests/smotastic/pocket-comms/99/changes',
    );

    expect(await list.json()).toEqual({ pullRequests: [attached] });
    expect(remove.status).toBe(204);
    expect(removed).toEqual([['kirk', { owner: 'smotastic', name: 'pocket-comms', number: 99 }]]);
    expect(changes.status).toBe(200);
    expect(await changes.json()).toMatchObject({ tooLarge: false, files: [{ path: 'a.ts' }] });
  });

  it('takes a GitLab owner in nested groups as one escaped path segment, and its forge', async () => {
    const removed: Array<unknown> = [];
    const nested = {
      forge: 'gitlab' as const,
      owner: 'group/sub',
      name: 'app',
      number: 12,
      url: 'https://gitlab.example.com/group/sub/app/-/merge_requests/12',
      title: 'feat: nested',
      state: 'open' as const,
    };
    const call = only({
      list: () => Effect.succeed([nested]),
      remove: (ref, pullRequest) => Effect.sync(() => void removed.push([ref, pullRequest])),
    });

    const list = await call('/api/v1/agents/kirk/pull-requests');
    const remove = await call('/api/v1/agents/kirk/pull-requests/group%2Fsub/app/12', {
      method: 'DELETE',
    });

    expect(await list.json()).toEqual({ pullRequests: [nested] });
    expect(remove.status).toBe(204);
    expect(removed).toEqual([['kirk', { owner: 'group/sub', name: 'app', number: 12 }]]);
  });

  it('answers 404 for the changes of a pull request the agent has not attached', async () => {
    const call = only({
      changes: (_, pullRequest) => Effect.fail(new PullRequestNotFoundError(pullRequest)),
    });

    const response = await call(
      '/api/v1/agents/kirk/pull-requests/smotastic/pocket-comms/7/changes',
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:pull-request-not-found',
    });
  });

  it('needs the allowed login', async () => {
    const call = only({ list: () => Effect.die('not called') });

    const response = await call('/api/v1/agents/kirk/pull-requests', { login: null });

    expect(response.status).toBe(403);
  });
});

describe('the task starts routes', () => {
  const only = (taskStarts: Partial<TaskStartsInbound['Service']>) =>
    serve({}, undefined, {}, {}, {}, {}, {}, {}, {}, {}, {}, taskStarts);
  const start = {
    source: 'kept' as const,
    delivery: 'not-sent' as const,
    reason: 'The agent waits for an answer, so the task was not sent.',
    prompt: 'Fix the login\n\nCloses #12',
    branch: 'fix/12-login',
    issue: 12,
    agent: { status: 'blocked' as const, ready: false },
  };

  it("reads an agent's task start, and none", async () => {
    const asked: Array<unknown> = [];
    const call = only({
      forAgent: (ref, fromIssue) =>
        Effect.sync(() => (asked.push([ref, fromIssue]), fromIssue ? undefined : start)),
    });

    const kept = await call('/api/v1/agents/w6D%3Ap1/task-start');
    const none = await call('/api/v1/agents/kirk/task-start?fromIssue=true');

    expect(kept.status).toBe(200);
    expect(await kept.json()).toEqual({ start });
    expect(await none.json()).toEqual({ start: null });
    expect(asked).toEqual([
      ['w6D:p1', false],
      ['kirk', true],
    ]);
  });

  it('sends a prompt and answers 409 for what may not be sent', async () => {
    const sent = await only({
      send: (_ref, input) =>
        Effect.succeed(
          input.anyway === true
            ? { delivery: 'delivered' as const, reason: undefined }
            : { delivery: 'not-sent' as const, reason: 'refused' },
        ),
    })('/api/v1/agents/kirk/task-start/send', json({ prompt: 'Go', anyway: true }));
    expect(sent.status).toBe(200);
    expect(await sent.json()).toEqual({ delivery: 'delivered', reason: null });

    const failing = async (error: unknown) => {
      const response = await only({ send: () => Effect.fail(error as never) })(
        '/api/v1/agents/kirk/task-start/send',
        json({ prompt: 'Go' }),
      );
      return [response.status, ((await response.json()) as { type: string }).type];
    };
    expect(await failing(new AgentNotReadyError({ ref: 'kirk', status: 'blocked' }))).toEqual([
      409,
      'urn:pocket-comms:problem:agent-not-ready',
    ]);
    expect(await failing(new DeliveryUncertainError({ ref: 'kirk' }))).toEqual([
      409,
      'urn:pocket-comms:problem:delivery-uncertain',
    ]);
    expect(await failing(new NoTaskStartError({ ref: 'kirk' }))).toEqual([
      409,
      'urn:pocket-comms:problem:no-task-start',
    ]);
  });

  it('dismisses a task start', async () => {
    const dismissed: Array<string> = [];
    const response = await only({
      dismiss: (ref) => Effect.sync(() => void dismissed.push(ref)),
    })('/api/v1/agents/kirk/task-start/dismiss', { method: 'POST' });

    expect(response.status).toBe(204);
    expect(dismissed).toEqual(['kirk']);
  });

  it("starts an agent in an issue's worktree, 404 for another branch and 409 for a busy one", async () => {
    const created = {
      workspace: 'w5',
      branch: 'fix/12-login',
      path: '/worktrees/fix-12-login',
      agent: { ref: 'fix-12-login', started: true, prompted: true, note: undefined },
    };
    const asked: Array<unknown> = [];
    const ok = await only({
      startInWorktree: (input) => Effect.sync(() => (asked.push(input), created)),
    })('/api/v1/planets/app/issues/12/start-agent', json({ branch: 'fix/12-login', agent: 'pi' }));
    expect(ok.status).toBe(201);
    expect(asked).toEqual([{ planet: 'app', number: 12, branch: 'fix/12-login', agent: 'pi' }]);

    const failing = async (error: unknown) =>
      (
        await only({ startInWorktree: () => Effect.fail(error as never) })(
          '/api/v1/planets/app/issues/12/start-agent',
          json({ branch: 'fix/12-login', agent: 'claude' }),
        )
      ).status;
    expect(await failing(new WorktreeNotFoundError({ branch: 'master' }))).toBe(404);
    expect(await failing(new WorktreeBusyError({ branch: 'fix/12-login' }))).toBe(409);

    const invalid = await only({})(
      '/api/v1/planets/app/issues/12/start-agent',
      json({ branch: 'fix/12-login', agent: 'codex' }),
    );
    expect(invalid.status).toBe(422);
  });
});

describe('the models and usage routes (spec 048)', () => {
  const only = (
    models: Partial<ModelsInbound['Service']>,
    usage: Partial<UsageInbound['Service']> = {},
  ) =>
    serve({}, undefined, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, models, usage);
  const settings = {
    claude: { choices: [{ id: 'opus', label: 'Opus' }], default: 'opus' },
    pi: { choices: [], default: undefined },
    missions: { choices: [{ id: 'opus', label: 'Opus' }], default: undefined },
    brainstorm: { choices: [], default: undefined, setUp: false },
  };

  it('answers the model defaults', async () => {
    const call = only({ settings: Effect.succeed(settings) });
    const response = await call('/api/v1/models');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      claude: { choices: [{ id: 'opus', label: 'Opus' }], default: 'opus' },
      pi: { choices: [], default: null },
      missions: { choices: [{ id: 'opus', label: 'Opus' }], default: null },
      brainstorm: { choices: [], default: null, setUp: false },
    });
  });

  it('saves the defaults, and answers 422 for a model not offered', async () => {
    const saved: Array<unknown> = [];
    const call = only({
      saveDefaults: (defaults) =>
        defaults.claude === 'gpt'
          ? Effect.fail(
              new InvalidInputError({ issues: [{ field: 'claude', message: 'Not offered.' }] }),
            )
          : Effect.sync(() => (saved.push(defaults), settings)),
    });
    const put = (body: unknown) => ({ ...json(body), method: 'PUT' });
    expect((await call('/api/v1/models/defaults', put({ claude: 'opus' }))).status).toBe(200);
    expect(saved).toEqual([{ claude: 'opus' }]);
    expect((await call('/api/v1/models/defaults', put({ claude: 'gpt' }))).status).toBe(422);
  });

  it("changes an agent's model, 409 while it is busy", async () => {
    const call = only({
      changeModel: (ref) =>
        ref === 'kirk'
          ? Effect.void
          : Effect.fail(new AgentBusyError({ ref, reason: 'The agent is working.' })),
    });
    expect((await call('/api/v1/agents/kirk/model', json({ model: 'haiku' }))).status).toBe(204);
    const busy = await call('/api/v1/agents/spock/model', json({ model: 'haiku' }));
    expect(busy.status).toBe(409);
    expect(await busy.json()).toMatchObject({ type: 'urn:pocket-comms:problem:agent-busy' });
  });

  it("answers an agent's usage, 404 without a conversation", async () => {
    const call = only(
      {},
      {
        agent: (ref) =>
          ref === 'kirk'
            ? Effect.succeed({
                model: 'claude-opus-5-5',
                inputTokens: 10,
                outputTokens: 2,
                cost: { usd: 0.5, estimated: true },
              })
            : Effect.fail(new UsageConversationUnavailableError({ ref, reason: 'None.' })),
      },
    );
    const response = await call('/api/v1/agents/kirk/usage');
    expect(await response.json()).toEqual({
      model: 'claude-opus-5-5',
      inputTokens: 10,
      outputTokens: 2,
      cost: { usd: 0.5, estimated: true },
    });
    expect((await call('/api/v1/agents/bones/usage')).status).toBe(404);
  });

  it("answers the overview's usage since a time, 422 without one", async () => {
    const asked: Array<number> = [];
    const call = only(
      {},
      {
        overall: (since) =>
          Effect.sync(() => {
            asked.push(since);
            return {
              limits: { at: 5, windows: [{ name: 'five_hour', usedPercent: 42, resetsAt: 9 }] },
              today: { inputTokens: 1, outputTokens: 2, cost: undefined },
            };
          }),
      },
    );
    const response = await call('/api/v1/usage?since=1000');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      limits: { at: 5, windows: [{ name: 'five_hour', usedPercent: 42, resetsAt: 9 }] },
      today: { inputTokens: 1, outputTokens: 2, cost: null },
    });
    expect(asked).toEqual([1000]);
    expect((await call('/api/v1/usage')).status).toBe(422);
  });
});

describe('the alerts and to-dos API', () => {
  const todos = (inbound: Partial<TodosInbound['Service']>) =>
    serve(
      {},
      undefined,
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      inbound,
    );
  const todo = {
    id: '2026-12-05-vm-disk-filling',
    title: 'Disk is 84 % full',
    source: 'alert' as const,
    planet: 'pocket-cloud',
    status: 'open' as const,
    created: '2026-12-05T08:14:30.000Z',
    resolved: null,
    startsAt: '2026-12-05T08:14:00Z',
    labels: { alertname: 'VmDiskFilling' },
    description: 'Prune.',
    links: [],
    diagnosis: null,
    investigation: null,
    otherFirings: [],
  };

  it('reads an Alertmanager webhook into alerts, ignoring its other fields', async () => {
    const receive = vi.fn((_alerts: unknown) =>
      Effect.succeed({ created: ['2026-12-05-vm-disk-filling'], changed: [] }),
    );
    const call = todos({ receive });

    const response = await call(
      '/api/v1/memory/alerts',
      json({
        version: '4',
        groupKey: '{}:{alertname="VmDiskFilling"}',
        status: 'firing',
        receiver: 'comms',
        alerts: [
          {
            status: 'firing',
            labels: { alertname: 'VmDiskFilling' },
            annotations: { summary: 'Disk is 84 % full' },
            startsAt: '2026-12-05T08:14:00Z',
            endsAt: '0001-01-01T00:00:00Z',
            generatorURL: '',
            fingerprint: '3f9a',
          },
          {
            status: 'resolved',
            labels: { alertname: 'Other' },
            startsAt: '2026-12-05T07:00:00Z',
            endsAt: '2026-12-05T08:00:00Z',
            fingerprint: 'b1',
            dashboardURL: 'http://grafana/d/1',
            values: { A: 1 },
          },
        ],
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      created: ['2026-12-05-vm-disk-filling'],
      changed: [],
    });
    expect(receive).toHaveBeenCalledWith([
      {
        status: 'firing',
        fingerprint: '3f9a',
        startsAt: '2026-12-05T08:14:00Z',
        endsAt: undefined,
        labels: { alertname: 'VmDiskFilling' },
        annotations: { summary: 'Disk is 84 % full' },
        generatorURL: undefined,
        dashboardURL: undefined,
        panelURL: undefined,
      },
      {
        status: 'resolved',
        fingerprint: 'b1',
        startsAt: '2026-12-05T07:00:00Z',
        endsAt: '2026-12-05T08:00:00Z',
        labels: { alertname: 'Other' },
        annotations: {},
        generatorURL: undefined,
        dashboardURL: 'http://grafana/d/1',
        panelURL: undefined,
      },
    ]);
  });

  it('refuses alerts without the allowed login', async () => {
    const receive = vi.fn(() => Effect.succeed({ created: [], changed: [] }));
    const response = await todos({ receive })('/api/v1/memory/alerts', {
      ...json({ alerts: [] }),
      login: null,
    });
    expect(response.status).toBe(403);
    expect(receive).not.toHaveBeenCalled();
  });

  it('answers 503 without a memory core and when a change is not pushed', async () => {
    const notConfigured = await todos({
      receive: () => Effect.fail(new MemoryCoreNotConfiguredError()),
    })('/api/v1/memory/alerts', json({ alerts: [] }));
    expect(notConfigured.status).toBe(503);
    expect(await notConfigured.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:memory-core-not-configured',
    });

    const notPushed = await todos({
      receive: () => Effect.fail(new MemoryCorePushError({ reason: 'Gitea is down.' })),
    })('/api/v1/memory/alerts', json({ alerts: [] }));
    expect(notPushed.status).toBe(503);
    expect(await notPushed.json()).toMatchObject({
      type: 'urn:pocket-comms:problem:memory-core-not-pushed',
    });
  });

  it('reads and closes to-dos', async () => {
    const call = todos({
      read: () => Effect.succeed(todo),
      done: () => Effect.succeed({ ...todo, status: 'done' as const }),
    });

    expect(await (await call(`/api/v1/memory/todos/${todo.id}`)).json()).toEqual(todo);
    const done = await call(`/api/v1/memory/todos/${todo.id}/done`, { method: 'POST' });
    expect(await done.json()).toMatchObject({ status: 'done' });
  });

  it('has no memory core endpoint at the paths before spec 055', async () => {
    const call = todos({
      receive: () => Effect.die('not called'),
      read: () => Effect.die('not called'),
      diagnose: () => Effect.die('not called'),
    });
    expect((await call('/api/v1/alerts', json({ alerts: [] }))).status).toBe(404);
    expect((await call('/api/v1/todos')).status).toBe(404);
    expect((await call(`/api/v1/todos/${todo.id}`)).status).toBe(404);
    expect((await call(`/api/v1/todos/${todo.id}/diagnosis`, json({ text: 'x' }))).status).toBe(
      404,
    );
  });

  it('answers 404 for an unknown to-do and refuses an id with a slash', async () => {
    const call = todos({ read: (id) => Effect.fail(new TodoNotFoundError({ id })) });
    const missing = await call('/api/v1/memory/todos/nope');
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ type: 'urn:pocket-comms:problem:todo-not-found' });
    expect((await call('/api/v1/memory/todos/a%2Fb')).status).not.toBe(200);
  });

  it('starts an investigation with the chosen agent and model', async () => {
    const investigate = vi.fn((_input: unknown) =>
      Effect.succeed({
        workspace: 'w1',
        branch: `chore/investigate-${todo.id}`,
        path: '/worktrees/x',
        agent: { ref: 'x', started: true, prompted: true, note: undefined },
        todoNote: undefined,
      }),
    );
    const response = await todos({ investigate })(
      `/api/v1/memory/todos/${todo.id}/investigate`,
      json({ agent: { kind: 'claude', model: 'sonnet' } }),
    );
    expect(response.status).toBe(201);
    expect(investigate).toHaveBeenCalledWith({ id: todo.id, agent: 'claude', model: 'sonnet' });
  });

  it('answers 409 for a second investigation', async () => {
    const response = await todos({
      investigate: () =>
        Effect.fail(new InvestigationExistsError({ id: todo.id, branch: 'chore/investigate-x' })),
    })(`/api/v1/memory/todos/${todo.id}/investigate`, json({ agent: { kind: 'claude' } }));
    expect(response.status).toBe(409);
  });

  it('writes a diagnosis', async () => {
    const diagnose = vi.fn((_id: string, text: string) =>
      Effect.succeed({ ...todo, diagnosis: text }),
    );
    const response = await todos({ diagnose })(
      `/api/v1/memory/todos/${todo.id}/diagnosis`,
      json({ text: 'The cache grew.' }),
    );
    expect(response.status).toBe(200);
    expect(diagnose).toHaveBeenCalledWith(todo.id, 'The cache grew.');
  });
});

describe('the memory core API', () => {
  const memory = (inbound: Partial<MemoryInbound['Service']>) =>
    serve(
      {},
      undefined,
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      inbound,
    );
  const row = {
    id: 'disk-3',
    title: 'Disk is 91 % full',
    source: 'alert' as const,
    planet: 'pocket-cloud',
    status: 'done' as const,
    created: '2026-12-03T08:00:30.000Z',
    resolved: '2026-12-03T09:00:00.000Z',
    investigation: null,
    state: 'closed-by-itself' as const,
    firings: 3,
  };
  const note = {
    id: 'docker-cache',
    title: 'Docker cache',
    tags: ['disk'],
    created: '2026-12-02T08:00:00.000Z',
    summary: 'The Docker build cache fills the disk.',
    planet: 'pocket-cloud',
    updated: '2026-12-03T08:00:00.000Z',
  };
  const noteInput = {
    summary: note.summary,
    planet: note.planet,
    tags: note.tags,
    body: '# Docker cache',
  };
  const fullNote = { ...note, body: '# Docker cache', links: [] };
  const change = {
    commit: 'bbb',
    at: '2026-12-03T08:00:00.000Z',
    id: 'docker-cache',
    kind: 'note' as const,
    change: 'added' as const,
    title: 'Docker cache',
    exists: true,
  };

  it('lists the to-dos per alert, the notes, one note and the changes', async () => {
    const call = memory({
      todos: Effect.succeed({ configured: true, rows: [row] }),
      notes: () => Effect.succeed({ configured: true, notes: [note] }),
      note: () =>
        Effect.succeed({
          ...note,
          body: '# Docker cache',
          links: [{ id: 'disk-3', kind: 'todo' as const, title: 'Disk' }],
        }),
      changes: Effect.succeed({ configured: true, changes: [change] }),
    });

    expect(await (await call('/api/v1/memory/todos')).json()).toEqual({
      configured: true,
      rows: [row],
    });
    expect(await (await call('/api/v1/memory/notes')).json()).toEqual({
      configured: true,
      notes: [note],
    });
    expect(await (await call('/api/v1/memory/notes/docker-cache')).json()).toMatchObject({
      body: '# Docker cache',
      links: [{ id: 'disk-3', kind: 'todo' }],
    });
    expect(await (await call('/api/v1/memory/changes')).json()).toEqual({
      configured: true,
      changes: [change],
    });
  });

  it('answers 404 for an unknown note, 503 when the memory core cannot be read', async () => {
    const call = memory({
      note: (id) => Effect.fail(new NoteNotFoundError({ id })),
      changes: Effect.fail(new MemoryCoreError({ reason: 'git failed' })),
    });
    const missing = await call('/api/v1/memory/notes/nope');
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ type: 'urn:pocket-comms:problem:note-not-found' });
    expect((await call('/api/v1/memory/changes')).status).toBe(503);
  });

  it('passes the note filters on', async () => {
    const notes = vi.fn((_filter: unknown) => Effect.succeed({ configured: true, notes: [note] }));
    const call = memory({ notes });
    const response = await call(
      '/api/v1/memory/notes?planet=pocket-cloud&tag=disk&q=build%20cache',
    );
    expect(response.status).toBe(200);
    expect(notes).toHaveBeenCalledWith({ planet: 'pocket-cloud', tag: 'disk', q: 'build cache' });
  });

  it('creates, replaces and deletes notes', async () => {
    const createNote = vi.fn((_id: string, _input: unknown) => Effect.succeed(fullNote));
    const replaceNote = vi.fn((_id: string, _input: unknown) => Effect.succeed(fullNote));
    const deleteNote = vi.fn((_id: string) => Effect.void);
    const call = memory({ createNote, replaceNote, deleteNote });

    const created = await call('/api/v1/memory/notes', json({ id: 'docker-cache', ...noteInput }));
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual(fullNote);
    expect(createNote).toHaveBeenCalledWith('docker-cache', noteInput);

    const replaced = await call('/api/v1/memory/notes/docker-cache', {
      ...json(noteInput),
      method: 'PUT',
    });
    expect(replaced.status).toBe(200);
    expect(replaceNote).toHaveBeenCalledWith('docker-cache', noteInput);

    const deleted = await call('/api/v1/memory/notes/docker-cache', { method: 'DELETE' });
    expect(deleted.status).toBe(204);
    expect(deleteNote).toHaveBeenCalledWith('docker-cache');
  });

  it('answers 409, 404 and 422 for note writes that fail', async () => {
    const call = memory({
      createNote: (id) => Effect.fail(new NoteExistsError({ id })),
      replaceNote: () =>
        Effect.fail(
          new InvalidInputError({ issues: [{ field: 'summary', message: 'One line.' }] }),
        ),
      deleteNote: (id) => Effect.fail(new NoteNotFoundError({ id })),
    });

    const exists = await call('/api/v1/memory/notes', json({ id: 'docker-cache', ...noteInput }));
    expect(exists.status).toBe(409);
    expect(await exists.json()).toMatchObject({ type: 'urn:pocket-comms:problem:note-exists' });
    const invalid = await call('/api/v1/memory/notes/docker-cache', {
      ...json(noteInput),
      method: 'PUT',
    });
    expect(invalid.status).toBe(422);
    expect(JSON.stringify(await invalid.json())).toContain('summary');
    expect((await call('/api/v1/memory/notes/nope', { method: 'DELETE' })).status).toBe(404);
    expect((await call('/api/v1/memory/notes', json({ id: '../x', ...noteInput }))).status).toBe(
      422,
    );
  });

  it('answers 404 for a replace of no note, 503 for a write that is not pushed', async () => {
    const notPushed = () =>
      Effect.fail(
        new MemoryCorePushError({ reason: 'The memory core was committed but not pushed' }),
      );
    const call = memory({
      createNote: notPushed,
      replaceNote: (id) =>
        id === 'nope' ? Effect.fail(new NoteNotFoundError({ id })) : notPushed(),
      deleteNote: notPushed,
    });
    const put = (id: string) =>
      call(`/api/v1/memory/notes/${id}`, { ...json(noteInput), method: 'PUT' });

    expect((await put('nope')).status).toBe(404);
    for (const response of [
      await call('/api/v1/memory/notes', json({ id: 'docker-cache', ...noteInput })),
      await put('docker-cache'),
      await call('/api/v1/memory/notes/docker-cache', { method: 'DELETE' }),
    ]) {
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({
        type: 'urn:pocket-comms:problem:memory-core-not-pushed',
      });
    }
  });

  it('refuses a caller without the owner login', async () => {
    const call = memory({ todos: Effect.succeed({ configured: false, rows: [] }) });
    expect((await call('/api/v1/memory/todos', { login: null })).status).toBe(403);
  });
});

describe('the memory core setting API (spec 056)', () => {
  const settingsServe = (inbound: Partial<MemoryCoreSettingsInbound['Service']>) =>
    serve(
      {},
      undefined,
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      inbound,
    );
  const answer = {
    setting: {
      host: 'github' as const,
      url: 'https://github.com/smotastic/memory-core.git',
      access: 'token' as const,
      tokenSet: true,
    },
    missionBotAvailable: true,
    author: { name: 'smotastic', email: '1+smotastic@users.noreply.github.com' },
    status: { state: 'connected' as const, user: 'smotastic', at: '2026-12-07T10:00:00.000Z' },
  };
  const put = (body: unknown) => ({ ...json(body), method: 'PUT' });

  it('answers the setting, and no setting before the first save', async () => {
    const call = settingsServe({
      settings: Effect.succeed({
        setting: undefined,
        missionBotAvailable: false,
        author: undefined,
        status: { state: 'none' },
      }),
    });

    const response = await call('/api/v1/memory/settings');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      setting: null,
      missionBotAvailable: false,
      author: null,
      status: { state: 'none' },
    });
  });

  it('answers and saves a local memory core (spec 066)', async () => {
    let sent: unknown;
    const local = {
      setting: { access: 'local' as const },
      missionBotAvailable: false,
      author: { name: 'Pocket Comms', email: 'pocket-comms@localhost' },
      status: { state: 'local' as const, at: '2026-12-08T10:00:00.000Z' },
    };
    const call = settingsServe({
      settings: Effect.succeed(local),
      save: (input) =>
        Effect.sync(() => {
          sent = input;
          return local;
        }),
    });

    const read = await call('/api/v1/memory/settings');
    expect(await read.json()).toEqual(local);
    const saved = await call('/api/v1/memory/settings', put({ access: 'local' }));

    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual(local);
    expect(sent).toEqual({ access: 'local' });
  });

  it('saves a setting and answers it without the token', async () => {
    let sent: unknown;
    const call = settingsServe({
      save: (input) =>
        Effect.sync(() => {
          sent = input;
          return answer;
        }),
    });

    const response = await call(
      '/api/v1/memory/settings',
      put({ host: 'github', url: answer.setting.url, access: 'token', token: 'ghp_secret' }),
    );

    expect(response.status).toBe(200);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual(answer);
    expect(text).not.toContain('ghp_secret');
    expect(sent).toEqual({
      host: 'github',
      url: answer.setting.url,
      access: 'token',
      token: 'ghp_secret',
    });
  });

  it.each([
    [
      'a refused token',
      new GitHostRefusedError({ reason: 'GitHub refused the token.' }),
      422,
      'urn:pocket-comms:problem:memory-core-setting-refused',
    ],
    [
      'git that cannot reach the repository',
      new GitHostRefusedError({ reason: 'git cannot reach https://x/a/b.git: not found' }),
      422,
      'urn:pocket-comms:problem:memory-core-setting-refused',
    ],
    [
      'a clone that cannot be written',
      new MemoryCoreError({ reason: "The memory core's move failed: EACCES" }),
      503,
      'urn:pocket-comms:problem:memory-core-unavailable',
    ],
    [
      'unpushed commits',
      new MemoryCoreMoveRefusedError({
        reason: 'The memory core has commits that are not pushed yet.',
      }),
      409,
      'urn:pocket-comms:problem:memory-core-move-refused',
    ],
    [
      'a setting file that cannot be written',
      new MemoryCoreSettingsStoreError({ reason: 'memory-core.json cannot be written (EACCES).' }),
      503,
      'urn:pocket-comms:problem:memory-core-settings-unavailable',
    ],
  ])('answers %s as a problem with its reason', async (_, error, status, type) => {
    const call = settingsServe({ save: () => Effect.fail(error) });

    const response = await call(
      '/api/v1/memory/settings',
      put({ host: 'github', url: answer.setting.url, access: 'token', token: 'ghp_secret' }),
    );

    expect(response.status).toBe(status);
    const body = (await response.json()) as { readonly type: string; readonly detail: string };
    expect(body.type).toBe(type);
    expect(body.detail).toBe(error.reason);
  });

  it('names each field the domain refuses', async () => {
    const call = settingsServe({
      save: () =>
        Effect.fail(
          new InvalidInputError({
            issues: [{ field: 'access', message: 'This instance has no mission bot.' }],
          }),
        ),
    });

    const response = await call(
      '/api/v1/memory/settings',
      put({ host: 'gitea', url: 'http://localhost:3000/a/b', access: 'mission-bot' }),
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      errors: [{ field: 'access', message: 'This instance has no mission bot.' }],
    });
  });
});

describe('the settings endpoints', () => {
  const view = {
    settings: [
      {
        key: 'giteaToken',
        group: 'forge',
        kind: 'text',
        secret: true,
        needsRestart: false,
        envName: 'COMMS_GITEA_TOKEN',
        status: 'set' as const,
      },
    ],
    restartNeeded: false,
    canRestart: true,
  };
  const withSettings = (instanceSettings: Partial<InstanceSettingsInbound['Service']>) =>
    serve(
      {},
      undefined,
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      instanceSettings,
    );

  it('answers the settings with a secret only by its status', async () => {
    const response = await withSettings({ read: Effect.succeed(view) })('/api/v1/settings');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(view);
  });

  it('names each setting that fails its check', async () => {
    const call = withSettings({
      change: () =>
        Effect.fail(
          new InvalidInputError({
            issues: [{ field: 'port', message: 'Give a port number from 1 to 65535.' }],
          }),
        ),
    });
    const response = await call('/api/v1/settings', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ values: { port: 'abc' } }),
    });
    expect(response.status).toBe(422);
    expect(JSON.stringify(await response.json())).toContain('port');
  });

  it('restarts, or answers 409 without a service manager', async () => {
    expect(
      (await withSettings({ restart: Effect.void })('/api/v1/settings/restart', { method: 'POST' }))
        .status,
    ).toBe(204);
    const refused = withSettings({
      restart: Effect.fail(new RestartUnavailableError({ reason: 'No service manager.' })),
    });
    expect((await refused('/api/v1/settings/restart', { method: 'POST' })).status).toBe(409);
  });

  it("lists, replaces and removes the mission bot's tokens per host, never a token", async () => {
    const tokens = { hosts: [{ host: 'github.com', status: 'set' as const }] };
    const replaced: Array<[string, string]> = [];
    const removed: Array<string> = [];
    const call = withSettings({
      botTokens: Effect.succeed(tokens),
      replaceBotToken: (host, token) =>
        Effect.sync(() => {
          replaced.push([host, token]);
          return tokens;
        }),
      removeBotToken: (host) =>
        Effect.sync(() => {
          removed.push(host);
          return { hosts: [] };
        }),
    });
    const listed = await call('/api/v1/settings/mission-bot-tokens');
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual(tokens);
    const put = await call('/api/v1/settings/mission-bot-tokens/github.com', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'bot-secret' }),
    });
    expect(put.status).toBe(200);
    expect(JSON.stringify(await put.json())).not.toContain('bot-secret');
    expect(replaced).toEqual([['github.com', 'bot-secret']]);
    const deleted = await call('/api/v1/settings/mission-bot-tokens/github.com', {
      method: 'DELETE',
    });
    expect(deleted.status).toBe(200);
    expect(removed).toEqual(['github.com']);
  });

  it('lists, makes and revokes buddy tokens; a made token is answered once (spec 070)', async () => {
    const made: Array<string> = [];
    const revoked: Array<string> = [];
    const call = withSettings({
      buddyTokens: Effect.succeed({ names: [{ name: 'm5', status: 'set' as const }] }),
      makeBuddyToken: (name) =>
        Effect.sync(() => {
          made.push(name);
          return { name, token: 'buddy-secret' };
        }),
      revokeBuddyToken: (name) =>
        Effect.sync(() => {
          revoked.push(name);
          return { names: [] };
        }),
    });
    const listed = await call('/api/v1/settings/buddy-tokens');
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual({ names: [{ name: 'm5', status: 'set' }] });
    const posted = await call('/api/v1/settings/buddy-tokens', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'm5-stopwatch' }),
    });
    expect(posted.status).toBe(201);
    expect(await posted.json()).toEqual({ name: 'm5-stopwatch', token: 'buddy-secret' });
    expect(made).toEqual(['m5-stopwatch']);
    const deleted = await call('/api/v1/settings/buddy-tokens/m5', { method: 'DELETE' });
    expect(deleted.status).toBe(200);
    expect(revoked).toEqual(['m5']);
  });

  it('lists, makes and revokes tool tokens; a made token is answered once', async () => {
    const made: Array<string> = [];
    const revoked: Array<string> = [];
    const call = withSettings({
      toolTokens: Effect.succeed({ names: [{ name: 'bridge', status: 'set' as const }] }),
      makeToolToken: (name) =>
        Effect.sync(() => {
          made.push(name);
          return { name, token: 'tool-secret' };
        }),
      revokeToolToken: (name) =>
        Effect.sync(() => {
          revoked.push(name);
          return { names: [] };
        }),
    });
    const listed = await call('/api/v1/settings/tool-tokens');
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual({ names: [{ name: 'bridge', status: 'set' }] });
    const posted = await call('/api/v1/settings/tool-tokens', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'pocket-bridge' }),
    });
    expect(posted.status).toBe(201);
    expect(await posted.json()).toEqual({ name: 'pocket-bridge', token: 'tool-secret' });
    expect(made).toEqual(['pocket-bridge']);
    const deleted = await call('/api/v1/settings/tool-tokens/bridge', { method: 'DELETE' });
    expect(deleted.status).toBe(200);
    expect(revoked).toEqual(['bridge']);
  });

  it('names a tool token name that fails its check', async () => {
    const call = withSettings({
      makeToolToken: () =>
        Effect.fail(
          new InvalidInputError({ issues: [{ field: 'name', message: 'This name is in use.' }] }),
        ),
    });
    const response = await call('/api/v1/settings/tool-tokens', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'bridge' }),
    });
    expect(response.status).toBe(422);
    expect(JSON.stringify(await response.json())).toContain('name');
  });

  it("answers the home listener's port and fingerprint (spec 070)", async () => {
    const call = serve(
      {},
      undefined,
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      { state: Effect.succeed({ on: true, port: 4431, fingerprint: 'AB:CD' }) },
    );
    const response = await call('/api/v1/settings/home-listener');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ on: true, port: 4431, fingerprint: 'AB:CD' });
  });

  it('refuses a voice message on the main server with a buddy token alone (spec 070)', async () => {
    const delivered: Array<string> = [];
    const call = serve(
      {},
      undefined,
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {
        deliver: (_token, id) =>
          Effect.sync(() => {
            delivered.push(id);
            return { delivered: true as const };
          }),
        latestFirmware: () => Effect.die('The main server serves no firmware to a buddy token.'),
        firmware: () => Effect.die('The main server serves no firmware to a buddy token.'),
      },
    );
    const response = await call('/home/v1/voice-messages/0b6e2f4a-9c1d-4e8b-a7f3-2d5c6b1a9e00', {
      method: 'PUT',
      login: null,
      headers: { 'content-type': 'audio/wav', authorization: 'Bearer buddy-token' },
      body: new Uint8Array([1, 2, 3]),
    });
    expect(response.status).toBe(403);
    expect(delivered).toEqual([]);
    // Release firmware too (spec 071).
    for (const path of ['latest', '0.1.3']) {
      const firmware = await call(`/home/v1/firmware/m5-stopwatch/${path}`, {
        login: null,
        headers: { authorization: 'Bearer buddy-token' },
      });
      expect(firmware.status).toBe(403);
    }
  });

  it('names a buddy token name that fails its check', async () => {
    const call = withSettings({
      makeBuddyToken: () =>
        Effect.fail(
          new InvalidInputError({ issues: [{ field: 'name', message: 'This name is in use.' }] }),
        ),
    });
    const response = await call('/api/v1/settings/buddy-tokens', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'm5' }),
    });
    expect(response.status).toBe(422);
    expect(JSON.stringify(await response.json())).toContain('name');
  });

  it('names the host of a bot token that fails its check', async () => {
    const call = withSettings({
      replaceBotToken: () =>
        Effect.fail(
          new InvalidInputError({ issues: [{ field: 'host', message: 'Give a host name.' }] }),
        ),
    });
    const response = await call('/api/v1/settings/mission-bot-tokens/bad_host', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 't' }),
    });
    expect(response.status).toBe(422);
    expect(JSON.stringify(await response.json())).toContain('host');
  });

  it('needs the allowed login', async () => {
    const response = await withSettings({ read: Effect.succeed(view) })('/api/v1/settings', {
      login: null,
    });
    expect(response.status).toBe(403);
  });
});

describe('the MCP server (specs 073 to 076)', () => {
  const TOOL_TOKEN = 'tool-token-for-the-api-tests-000000';
  const created: Array<{ readonly title: string; readonly body: string }> = [];
  const updated: Array<{ readonly title: string; readonly body: string }> = [];
  /** The issues sent on a mission, as `<planet>#<number> <lane>`. */
  const sent: Array<string> = [];
  /** What was started directly in a worktree. */
  const implemented: Array<unknown> = [];
  const toolTokens = new Map([['pocket-bridge', Redacted.make(TOOL_TOKEN)]]);

  const fixTheHeader = {
    number: 7,
    title: 'Fix the header',
    body: 'It overlaps.',
    labels: ['mission:hop'],
    updatedAt: 0,
    url: 'http://gitea.test/owner/app/issues/7',
    state: 'open' as const,
    pull: false,
  };

  /** The fake ports of the real agent tools: the planets `app` (on Gitea) and `notes` (no forge). */
  const ports = Layer.mergeAll(
    Layer.mock(PlanetsOutbound, {
      load: Effect.succeed(
        Option.some({
          planets: [
            { name: 'app', autonomy: 'manual' as const },
            { name: 'notes', autonomy: 'manual' as const },
          ],
        }),
      ),
    }),
    Layer.mock(RepositoriesOutbound, {
      named: (names) =>
        Effect.succeed(
          ['app', 'notes']
            .filter((name) => names.includes(name))
            .map((name) => ({ name, path: `/work/${name}` })),
        ),
      list: Effect.succeed([
        { name: 'app', path: '/work/app' },
        { name: 'notes', path: '/work/notes' },
      ]),
      originUrl: (planet) =>
        Effect.succeed(planet.name === 'app' ? Option.some('gitea:owner/app.git') : Option.none()),
      worktrees: () => Effect.succeed([{ path: '/work/app', branch: 'master' }]),
      branchExists: () => Effect.succeed(false),
    }),
    Layer.mock(ForgeOutbound, {
      repositoryOf: () =>
        Effect.succeed({
          _tag: 'Found' as const,
          repository: {
            forge: 'gitea' as const,
            host: 'gitea',
            owner: 'owner',
            name: 'app',
            url: 'http://gitea.test/owner/app',
          },
          user: 'smotastic',
        }),
      repositoryDescription: () => Effect.succeed(Option.some('Phone web app')),
      openIssues: () => Effect.succeed([fixTheHeader]),
      issue: () => Effect.succeed(fixTheHeader),
      updateIssue: (_repository, _number, text) =>
        Effect.sync(() => {
          updated.push(text);
        }),
      createIssue: (_repository, issue) =>
        Effect.sync(() => {
          created.push(issue);
          return {
            number: created.length,
            url: `http://gitea.test/owner/app/issues/${created.length}`,
          };
        }),
    }),
    Layer.mock(AgentsInbound, {}),
    Layer.mock(ModelSettingsOutbound, { load: Effect.succeed({}) }),
    Layer.mock(PiModelsOutbound, {}),
    Layer.mock(IssuesInbound, {
      implement: (input) =>
        Effect.sync(() => {
          implemented.push(input);
          return {
            workspace: 'w1',
            branch: input.branch,
            path: '/worktrees/fix-7-fix-the-header',
            agent: {
              ref: 'fix-7-fix-the-header',
              started: true,
              prompted: true,
              note: undefined,
            },
            markNote: undefined,
          };
        }),
    }),
    Layer.mock(PlanetsInbound, {}),
    Layer.mock(MissionsInbound, {
      send: (planet, number, lane) =>
        Effect.sync(() => {
          sent.push(`${planet}#${number} ${lane}`);
          return {
            id: 'm1',
            planet,
            issue: { number, title: fixTheHeader.title, url: fixTheHeader.url },
            lane,
            state: 'queued' as const,
            sentAt: 0,
          };
        }),
    }),
    Layer.mock(MissionsOutbound, { load: Effect.succeed({ missions: [], seenAt: 0 }) }),
    Layer.succeed(InstanceSettingsOutbound, {
      home: '/home/me',
      current: Effect.sync(() => ({
        values: {},
        secrets: {},
        unreadable: [],
        botTokens: {},
        unreadableBotTokens: [],
        buddyTokens: {},
        unreadableBuddyTokens: [],
        toolTokens: Object.fromEntries(toolTokens),
        unreadableToolTokens: [],
        problem: undefined,
      })),
      changes: Stream.empty,
      save: () => Effect.die('not used'),
    }),
  );

  /** The real agent tools on the fake ports. */
  const serveMcp = () =>
    Effect.runSync(
      AgentToolsInbound.pipe(Effect.provide(AgentToolsInbound.layer.pipe(Layer.provide(ports)))),
    );

  const callWith = () => {
    const agentTools = serveMcp();
    return serve(
      {},
      undefined,
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      agentTools,
    );
  };

  const connect = async (call: ReturnType<typeof callWith>, token: string) => {
    const client = new Client({ name: 'pocket-bridge-test', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL('http://mini.tail5e6d.ts.net/mcp'), {
        fetch: (input, init) =>
          call(new URL(input instanceof URL ? input.href : String(input)).pathname, {
            ...init,
            login: null,
            host: 'mini.tail5e6d.ts.net',
          }),
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      }),
    );
    return client;
  };

  const tools = (headers: Record<string, string>) => ({
    method: 'POST',
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'test', version: '1.0.0' },
      },
    }),
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers,
    },
  });

  it('lists the tools and creates an issue on a test planet with a tool token', async () => {
    created.length = 0;
    const call = callWith();
    const client = await connect(call, TOOL_TOKEN);

    const listed = await client.listTools();
    expect(listed.tools.map((tool) => tool.name)).toEqual([
      'list_planets',
      'create_issue',
      'list_issues',
      'send_on_mission',
      'planet_status',
      'read_issue',
      'update_issue',
      'start_issue',
    ]);

    const planets = await client.callTool({ name: 'list_planets', arguments: {} });
    expect(planets.structuredContent).toEqual({
      planets: [{ name: 'app', description: 'Phone web app' }],
    });

    const issue = await client.callTool({
      name: 'create_issue',
      arguments: { planet: 'app', title: 'Capture ideas by voice', body: 'From pocket-bridge.' },
    });
    expect(issue.isError).not.toBe(true);
    expect(issue.structuredContent).toEqual({
      number: 1,
      url: 'http://gitea.test/owner/app/issues/1',
    });
    expect(created).toEqual([{ title: 'Capture ideas by voice', body: 'From pocket-bridge.' }]);

    const refused = await client.callTool({
      name: 'create_issue',
      arguments: { planet: 'notes', title: 'An idea', body: '' },
    });
    expect(refused.isError).toBe(true);
    expect(created).toHaveLength(1);
    await client.close();
  });

  it('lists the open issues of a planet', async () => {
    const client = await connect(callWith(), TOOL_TOKEN);
    const listed = await client.callTool({ name: 'list_issues', arguments: { planet: 'app' } });
    expect(listed.structuredContent).toEqual({
      issues: [
        {
          number: 7,
          title: 'Fix the header',
          url: 'http://gitea.test/owner/app/issues/7',
          lane: 'hop',
          mission: '',
        },
      ],
    });
    await client.close();
  });

  it('proposes a mission first, and sends it once the caller says the owner approved', async () => {
    const client = await connect(callWith(), TOOL_TOKEN);
    const request = {
      name: 'send_on_mission',
      arguments: { issues: [{ planet: 'app', number: 7, lane: 'hop' }] },
    };

    const listed = await client.listTools();
    expect(listed.tools.find((tool) => tool.name === request.name)).toMatchObject({
      annotations: { readOnlyHint: false },
      _meta: { 'pocket/approval': 'required' },
    });

    const proposed = await client.callTool(request);
    expect(proposed.structuredContent).toEqual({
      proposal: {
        tool: 'send_on_mission',
        input: request.arguments,
        summary: 'Send 1 issue on a mission:\n- app #7 "Fix the header": hop',
      },
    });
    expect(sent).toEqual([]);

    const answer = await client.callTool({ ...request, _meta: { 'pocket/approved': true } });
    expect(answer.structuredContent).toEqual({
      issues: [{ planet: 'app', number: 7, status: 'sent' }],
    });
    expect(sent).toEqual(['app#7 hop']);
    await client.close();
  });

  it('reads an issue, proposes its change, and makes it once the owner approved', async () => {
    updated.length = 0;
    const client = await connect(callWith(), TOOL_TOKEN);
    const read = await client.callTool({
      name: 'read_issue',
      arguments: { planet: 'app', number: 7 },
    });
    expect(read.structuredContent).toMatchObject({ number: 7, title: 'Fix the header' });
    const { version } = read.structuredContent as { readonly version: string };
    const request = {
      name: 'update_issue',
      arguments: { planet: 'app', number: 7, version, title: 'Fix the footer' },
    };

    const listed = await client.listTools();
    expect(listed.tools.find((tool) => tool.name === request.name)).toMatchObject({
      annotations: { readOnlyHint: false },
      _meta: { 'pocket/approval': 'required' },
    });

    const proposed = await client.callTool(request);
    expect(proposed.structuredContent).toEqual({
      proposal: {
        tool: 'update_issue',
        input: request.arguments,
        summary: 'Change app #7 "Fix the header":\nNew title: "Fix the footer"',
      },
    });
    expect(updated).toEqual([]);

    const answer = await client.callTool({ ...request, _meta: { 'pocket/approved': true } });
    expect(answer.structuredContent).toEqual({ number: 7, url: fixTheHeader.url });
    expect(updated).toEqual([{ title: 'Fix the footer', body: fixTheHeader.body }]);
    await client.close();
  });

  it('proposes a direct start, and starts the issue once the owner approved', async () => {
    const client = await connect(callWith(), TOOL_TOKEN);
    const request = {
      name: 'start_issue',
      arguments: { planet: 'app', number: 7, notes: 'Use the kit.', model: 'opus' },
    };

    const listed = await client.listTools();
    expect(listed.tools.find((tool) => tool.name === request.name)).toMatchObject({
      annotations: { readOnlyHint: false },
      _meta: { 'pocket/approval': 'required' },
    });

    const proposed = await client.callTool(request);
    expect(proposed.structuredContent).toMatchObject({
      proposal: {
        tool: 'start_issue',
        summary: expect.stringContaining('Start app #7 "Fix the header" now'),
      },
    });
    expect(implemented).toEqual([]);

    const answer = await client.callTool({ ...request, _meta: { 'pocket/approved': true } });
    expect(answer.structuredContent).toEqual({
      status: 'started',
      planet: 'app',
      number: 7,
      branch: 'fix/7-fix-the-header',
      agent: 'fix-7-fix-the-header',
    });
    expect(implemented).toEqual([
      {
        planet: 'app',
        number: 7,
        branch: 'fix/7-fix-the-header',
        additionalInformation: 'Use the kit.',
        model: 'opus',
      },
    ]);
    expect(sent).not.toContain('app#7 full-flight');
    await client.close();
  });

  it('refuses a request without a tool token, or with a wrong or revoked one', async () => {
    const call = callWith();
    for (const authorization of [undefined, 'Bearer wrong-token', 'Bearer access-token']) {
      const response = await call('/mcp', {
        ...tools(authorization === undefined ? {} : { authorization }),
        login: null,
        host: 'mini.tail5e6d.ts.net',
      });
      expect(response.status).toBe(401);
    }
    toolTokens.delete('pocket-bridge');
    const revoked = await call('/mcp', {
      ...tools({ authorization: `Bearer ${TOOL_TOKEN}` }),
      login: null,
      host: 'mini.tail5e6d.ts.net',
    });
    expect(revoked.status).toBe(401);
    toolTokens.set('pocket-bridge', Redacted.make(TOOL_TOKEN));
  });

  it("does not open /mcp with the owner's access", async () => {
    const call = callWith();
    const tailnet = await call('/mcp', tools({}));
    expect(tailnet.status).toBe(401);
    const local = await call('/mcp', {
      ...tools({ authorization: 'Bearer access-token' }),
      login: null,
      host: '127.0.0.1:4410',
    });
    expect(local.status).toBe(401);
  });

  it('answers no other method on /mcp without a tool token, also with the web app', async () => {
    const web = mkdtempSync(join(tmpdir(), 'comms-web-'));
    writeFileSync(join(web, 'index.html'), '<!doctype html><title>app</title>');
    const agentTools = serveMcp();
    const call = serve(
      {},
      web,
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      agentTools,
    );
    for (const method of ['GET', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      const response = await call('/mcp', { method, login: null, host: 'mini.tail5e6d.ts.net' });
      expect([401, 405]).toContain(response.status);
    }
  });

  it('opens no other route with a tool token', async () => {
    const call = callWith();
    const response = await call('/api/v1/planets', {
      headers: { authorization: `Bearer ${TOOL_TOKEN}` },
      login: null,
      host: 'mini.tail5e6d.ts.net',
    });
    expect(response.status).toBe(403);
  });
});
