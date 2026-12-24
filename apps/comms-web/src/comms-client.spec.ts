import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeCommsClient, RequestError } from './comms-client.js';
import { screenQuery } from './comms-queries.js';

/** A stand-in for the browser's EventSource that a test opens, fails and feeds by hand. */
class FakeEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static opened: Array<FakeEventSource> = [];
  readyState = FakeEventSource.CONNECTING;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  readonly listeners = new Map<string, (event: { data: string }) => void>();
  constructor(readonly url: string) {
    FakeEventSource.opened.push(this);
  }
  addEventListener(name: string, listener: (event: { data: string }) => void) {
    this.listeners.set(name, listener);
  }
  close() {
    this.closed = true;
    this.readyState = FakeEventSource.CLOSED;
  }
  /** The server answered a reconnect with an error status: the browser gives up on it. */
  fail(closed: boolean) {
    this.readyState = closed ? FakeEventSource.CLOSED : FakeEventSource.CONNECTING;
    this.onerror?.();
  }
}

beforeEach(() => {
  FakeEventSource.opened = [];
  vi.useFakeTimers();
  vi.stubGlobal('EventSource', FakeEventSource);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const unavailable = JSON.stringify({
  _tag: 'Unavailable',
  multiplexer: 'herdr',
  reason: 'Herdr is away',
});

describe('followOverview', () => {
  it('passes on each decoded event and whether the stream is open', () => {
    const states: Array<unknown> = [];
    const live: Array<boolean> = [];
    makeCommsClient('http://app').followOverview(
      (state) => states.push(state),
      (on) => live.push(on),
    );
    const [source] = FakeEventSource.opened;

    source?.onopen?.();
    source?.listeners.get('overview')?.({ data: unavailable });
    source?.listeners.get('overview')?.({ data: '{"not":"a state"}' });

    expect(source?.url).toBe('http://app/api/v1/events');
    expect(states).toEqual([
      { _tag: 'Unavailable', multiplexer: 'herdr', reason: 'Herdr is away' },
    ]);
    expect(live).toEqual([true]);
  });

  it('opens the stream again when the browser gave it up', () => {
    const live: Array<boolean> = [];
    makeCommsClient('http://app').followOverview(
      () => undefined,
      (on) => live.push(on),
    );

    FakeEventSource.opened[0]?.fail(true);
    vi.advanceTimersByTime(5_000);

    expect(live).toEqual([false]);
    expect(FakeEventSource.opened).toHaveLength(2);
  });

  it('leaves a reconnect the browser makes itself to the browser', () => {
    makeCommsClient('http://app').followOverview(
      () => undefined,
      () => undefined,
    );

    FakeEventSource.opened[0]?.fail(false);
    vi.advanceTimersByTime(5_000);

    expect(FakeEventSource.opened).toHaveLength(1);
  });

  it('stops for good when unsubscribed', () => {
    const stop = makeCommsClient('http://app').followOverview(
      () => undefined,
      () => undefined,
    );

    FakeEventSource.opened[0]?.fail(true);
    stop();
    vi.advanceTimersByTime(5_000);

    expect(FakeEventSource.opened).toHaveLength(1);
  });
});

describe('screenQuery', () => {
  it('reads the screen again every second', () => {
    expect(screenQuery(makeCommsClient('http://app'), 'kirk').refetchInterval).toBe(1000);
  });
});

describe('the tasks requests', () => {
  const answer = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: {
        'content-type': status >= 400 ? 'application/problem+json' : 'application/json',
      },
    });

  // The HTTP client may keep the first `fetch` it finds, so every test answers through one mock.
  const fetch = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

  beforeEach(() => {
    vi.useRealTimers();
    fetch.mockReset();
    vi.stubGlobal('fetch', fetch);
  });

  it('lists the planets', async () => {
    fetch.mockImplementation(async () =>
      answer(200, { planets: [{ name: 'pocket-comms', open: true }] }),
    );

    expect(await makeCommsClient('http://app').planets()).toEqual({
      planets: [{ name: 'pocket-comms', open: true }],
    });
  });

  it('lists the other repositories with a request of their own', async () => {
    fetch.mockImplementation(async () => answer(200, { repositories: ['setup'] }));

    expect(await makeCommsClient('http://app').otherRepositories()).toEqual({
      repositories: ['setup'],
    });
    expect(String(fetch.mock.calls[0]?.[0])).toBe('http://app/api/v1/other-repositories');
  });

  it('reads a preflight with a check this app does not know yet', async () => {
    const preflight = {
      result: 'go',
      checks: [
        { check: 'forge', passed: true, reason: "The repository is on the app's Gitea." },
        { check: 'warp-drive', passed: true, reason: 'The warp drive is ready.' },
      ],
      autonomy: { chosen: 'missions', effective: 'missions' },
      checkedAt: 1_795_600_000_000,
    };
    fetch.mockImplementation(async () => answer(200, preflight));

    expect(await makeCommsClient('http://app').preflight('pocket-home')).toEqual(preflight);
  });

  it('registers and unregisters a planet', async () => {
    fetch.mockImplementation(async () => new Response(null, { status: 204 }));
    const client = makeCommsClient('http://app');

    await client.registerPlanet('setup');
    await client.unregisterPlanet('setup');

    const sent = await Promise.all(
      fetch.mock.calls.map(async ([input, init]) => ({
        url: String(input instanceof Request ? input.url : input),
        method: input instanceof Request ? input.method : init?.method,
        body: input instanceof Request ? await input.text() : init?.body,
      })),
    );
    expect(sent.map(({ url, method }) => [method, url])).toEqual([
      ['POST', 'http://app/api/v1/planets'],
      ['DELETE', 'http://app/api/v1/planets/setup'],
    ]);
    expect(JSON.parse(String(sent[0]?.body))).toEqual({ name: 'setup' });
  });

  it('resumes a paused planet and sets its allowed apps (spec 037)', async () => {
    fetch.mockImplementation(async () => new Response(null, { status: 204 }));
    const client = makeCommsClient('http://app');

    await client.resumePlanet('pocket-lens');
    await client.allowApps('pocket-lens', ['pocket-lens']);

    const sent = await Promise.all(
      fetch.mock.calls.map(async ([input, init]) => ({
        url: String(input instanceof Request ? input.url : input),
        method: input instanceof Request ? input.method : init?.method,
        body: input instanceof Request ? await input.text() : init?.body,
      })),
    );
    expect(sent.map(({ url, method }) => [method, url])).toEqual([
      ['POST', 'http://app/api/v1/planets/pocket-lens/resume'],
      ['PUT', 'http://app/api/v1/planets/pocket-lens/apps'],
    ]);
    expect(JSON.parse(String(sent[1]?.body))).toEqual({ apps: ['pocket-lens'] });
  });

  it('posts a new task and returns the created worktree', async () => {
    fetch.mockImplementation(async () =>
      answer(201, { workspace: 'wK', branch: 'feat/x', path: '/w/feat-x' }),
    );

    const created = await makeCommsClient('http://app').createTask({
      planet: 'pocket-comms',
      task: 'X',
      branch: 'feat/x',
      agent: { kind: 'claude' },
    });

    expect(created).toEqual({ workspace: 'wK', branch: 'feat/x', path: '/w/feat-x' });
    const [input, init] = fetch.mock.calls[0] ?? [];
    expect(String(input instanceof Request ? input.url : input)).toBe('http://app/api/v1/tasks');
    const body = input instanceof Request ? await input.text() : init?.body;
    expect(JSON.parse(String(body))).toEqual({
      planet: 'pocket-comms',
      task: 'X',
      branch: 'feat/x',
      agent: { kind: 'claude' },
    });
  });

  it('reports the fields a validation problem names', async () => {
    fetch.mockImplementation(async () =>
      answer(422, {
        type: 'urn:pocket-comms:problem:invalid-request',
        title: 'The request is invalid',
        status: 422,
        errors: [{ field: 'branch', message: 'Name the branch <type>/<kebab-description>.' }],
      }),
    );

    const error = await makeCommsClient('http://app')
      .createTask({ planet: 'p', task: 'X', branch: 'Feature/X' })
      .catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(RequestError);
    expect(error).toMatchObject({
      status: 422,
      issues: [{ field: 'branch', message: 'Name the branch <type>/<kebab-description>.' }],
    });
  });

  it('closes an agent and names the problem of a refusal', async () => {
    fetch.mockImplementationOnce(async () => new Response(null, { status: 204 }));
    fetch.mockImplementationOnce(async () =>
      answer(409, {
        type: 'urn:pocket-comms:problem:worktree-has-changes',
        title: 'The worktree has changes',
        status: 409,
        detail: 'The worktree of kirk has uncommitted or untracked changes.',
      }),
    );
    const client = makeCommsClient('http://app');

    await client.closeAgent('kirk', true);
    const error = await client.closeAgent('kirk', false).catch((failure: unknown) => failure);

    const [input, init] = fetch.mock.calls[0] ?? [];
    expect(String(input instanceof Request ? input.url : input)).toBe(
      'http://app/api/v1/agents/kirk/close',
    );
    const body = input instanceof Request ? await input.text() : init?.body;
    expect(JSON.parse(String(body))).toEqual({ force: true });
    expect(error).toMatchObject({ status: 409, problem: 'worktree-has-changes' });
  });

  it("reads a planet's issues", async () => {
    fetch.mockImplementation(async () => answer(200, { _tag: 'ForgeNotReachable' }));

    expect(await makeCommsClient('http://app').issues('pocket comms')).toEqual({
      _tag: 'ForgeNotReachable',
    });
    const [input] = fetch.mock.calls[0] ?? [];
    expect(String(input instanceof Request ? input.url : input)).toBe(
      'http://app/api/v1/planets/pocket%20comms/issues',
    );
  });

  it('implements an issue on a branch', async () => {
    fetch.mockImplementation(async () =>
      answer(201, { workspace: 'wK', branch: 'feat/8-x', path: '/w/feat-8-x' }),
    );

    const created = await makeCommsClient('http://app').implementIssue(
      'pocket-comms',
      8,
      'feat/8-x',
    );

    expect(created).toEqual({ workspace: 'wK', branch: 'feat/8-x', path: '/w/feat-8-x' });
    const [input, init] = fetch.mock.calls[0] ?? [];
    expect(String(input instanceof Request ? input.url : input)).toBe(
      'http://app/api/v1/planets/pocket-comms/issues/8/implement',
    );
    const body = input instanceof Request ? await input.text() : init?.body;
    expect(JSON.parse(String(body))).toEqual({ branch: 'feat/8-x' });
  });

  it('implements an issue with additional information', async () => {
    fetch.mockImplementation(async () =>
      answer(201, { workspace: 'wK', branch: 'feat/8-x', path: '/w/feat-8-x' }),
    );

    await makeCommsClient('http://app').implementIssue('pocket-comms', 8, 'feat/8-x', 'A hint.');

    const [input, init] = fetch.mock.calls[0] ?? [];
    const body = input instanceof Request ? await input.text() : init?.body;
    expect(JSON.parse(String(body))).toEqual({
      branch: 'feat/8-x',
      additionalInformation: 'A hint.',
    });
  });

  it('implements an issue on a model', async () => {
    fetch.mockImplementation(async () =>
      answer(201, { workspace: 'wK', branch: 'feat/8-x', path: '/w/feat-8-x' }),
    );

    await makeCommsClient('http://app').implementIssue(
      'pocket-comms',
      8,
      'feat/8-x',
      undefined,
      'sonnet',
    );

    const [input, init] = fetch.mock.calls[0] ?? [];
    const body = input instanceof Request ? await input.text() : init?.body;
    expect(JSON.parse(String(body))).toEqual({ branch: 'feat/8-x', model: 'sonnet' });
  });

  it('closes an issue', async () => {
    fetch.mockImplementation(async () => new Response(null, { status: 204 }));

    await makeCommsClient('http://app').closeIssue('pocket-comms', 8);

    const [input, init] = fetch.mock.calls[0] ?? [];
    expect(String(input instanceof Request ? input.url : input)).toBe(
      'http://app/api/v1/planets/pocket-comms/issues/8/close',
    );
    expect(input instanceof Request ? input.method : init?.method).toBe('POST');
  });
});
