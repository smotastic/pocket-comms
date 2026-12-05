import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  hookSessionLabel,
  labelSession,
  ownsTerminal,
  parseProcesses,
  runningProcesses,
  sessionStartOf,
  type ProcessRow,
} from './hc-session.js';
import { commsSession } from './pi-extension.js';

let server: Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

// A socket that records each request line and answers it, or stays silent. `terminal.get` gets
// `terminal`: by default one whose foreground program is process 40.
const fakeHc = (silent = false, terminal: unknown = { foreground: { pid: 40 } }) => {
  const path = join(mkdtempSync(join(tmpdir(), 'hc-session-')), 'hc.sock');
  const requests: Array<unknown> = [];
  server = createServer((socket) => {
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      const end = buffer.indexOf('\n');
      if (end < 0) return;
      const request: unknown = JSON.parse(buffer.slice(0, end));
      requests.push(request);
      if (!silent) {
        const result = Reflect.get(Object(request), 'method') === 'terminal.get' ? terminal : {};
        socket.end(
          `${JSON.stringify({ jsonrpc: '2.0', id: Reflect.get(Object(request), 'id'), result })}\n`,
        );
      }
    });
  });
  return new Promise<{ path: string; requests: Array<unknown> }>((resolve) =>
    server?.listen(path, () => resolve({ path, requests })),
  );
};

const labelOf = (terminal: string, session: string) => ({
  jsonrpc: '2.0',
  id: 1,
  method: 'terminal.label',
  params: { terminal, labels: { 'comms.session': session } },
});

describe('sessionStartOf', () => {
  it('names the session of a SessionStart, and of nothing else', () => {
    const start = (session: string) =>
      JSON.stringify({ hook_event_name: 'SessionStart', session_id: session, source: 'clear' });

    expect(sessionStartOf(start('5e6a-77'))).toBe('5e6a-77');
    expect(sessionStartOf(start('../x'))).toBeUndefined();
    expect(
      sessionStartOf(JSON.stringify({ hook_event_name: 'Stop', session_id: 'a' })),
    ).toBeUndefined();
    expect(sessionStartOf('not json')).toBeUndefined();
  });
});

describe('labelSession', () => {
  it("labels the agent's hc terminal with its session", async () => {
    const hc = await fakeHc();

    await labelSession({ socket: hc.path, terminal: 't17', session: 'abc-1' });

    expect(hc.requests).toEqual([labelOf('t17', 'abc-1')]);
  });

  it('gives up quietly when hc is away or does not answer', async () => {
    const missing = join(mkdtempSync(join(tmpdir(), 'no-hc-')), 'hc.sock');
    await expect(
      labelSession({ socket: missing, terminal: 't1', session: 'a' }),
    ).resolves.toBeUndefined();

    const silent = await fakeHc(true);
    const started = Date.now();
    await labelSession({ socket: silent.path, terminal: 't1', session: 'a', limitMs: 100 });
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});

// The agent's Claude (40) runs in the terminal; its Bash tool runs a shell (45).
const tree = (...more: ReadonlyArray<ProcessRow>): ReadonlyArray<ProcessRow> => [
  { pid: 10, ppid: 1, command: 'hc' },
  { pid: 40, ppid: 10, command: 'claude' },
  { pid: 45, ppid: 40, command: '/bin/zsh' },
  ...more,
];

describe('ownsTerminal', () => {
  it("holds for a hook of the terminal's program, however many wrappers lie between", () => {
    expect(ownsTerminal(tree(), 40, 40)).toBe(true);
    const wrapped = tree(
      { pid: 41, ppid: 40, command: '/bin/sh' },
      { pid: 42, ppid: 41, command: 'prefix.sh' },
    );
    expect(ownsTerminal(wrapped, 42, 40)).toBe(true);
  });

  it('fails for the hook of a Claude started below the terminal program', () => {
    const probe = tree(
      { pid: 50, ppid: 45, command: 'python3' },
      { pid: 51, ppid: 50, command: 'claude' },
    );
    expect(ownsTerminal(probe, 51, 40)).toBe(false);
    // One the terminal's Claude starts directly.
    expect(ownsTerminal(tree({ pid: 52, ppid: 40, command: 'claude' }), 52, 40)).toBe(false);
  });

  it('fails when the processes cannot be told', () => {
    expect(ownsTerminal([], 40, 40)).toBe(false);
    expect(ownsTerminal(tree(), 99, 40)).toBe(false);
  });
});

describe('parseProcesses', () => {
  it("reads ps's rows, commands with spaces too", () => {
    const text = '    1     0 /sbin/launchd\n  58248 57969 /Applications/Herdr Core.app/x\nbad\n';
    expect(parseProcesses(text)).toEqual([
      { pid: 1, ppid: 0, command: '/sbin/launchd' },
      { pid: 58248, ppid: 57969, command: '/Applications/Herdr Core.app/x' },
    ]);
  });

  it('lists this test process below its parent', async () => {
    const rows = await runningProcesses();
    expect(rows.find((row) => row.pid === process.pid)?.ppid).toBe(process.ppid);
  });
});

describe('hookSessionLabel', () => {
  const input = JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'abc-1' });
  const getOf = (terminal: string) => ({
    jsonrpc: '2.0',
    id: 1,
    method: 'terminal.get',
    params: { terminal },
  });
  // The hook's parent is the given process, below the terminal's program (40, see fakeHc).
  const below =
    (command: string, between: ReadonlyArray<ProcessRow> = []) =>
    async () => [
      { pid: 1, ppid: 0, command: 'init' },
      { pid: 40, ppid: 1, command: 'claude' },
      ...between,
      { pid: process.ppid, ppid: between.at(-1)?.pid ?? 40, command },
    ];
  const own = below('/bin/sh');

  it('labels only inside an hc terminal', async () => {
    const hc = await fakeHc();

    await hookSessionLabel(input, {}, own);
    await hookSessionLabel(input, { HC_TERMINAL_ID: 't17' }, own);
    await hookSessionLabel(input, { HC_TERMINAL_ID: 't17', HC_TERMINAL_SOCKET: hc.path }, own);

    expect(hc.requests).toEqual([getOf('t17'), labelOf('t17', 'abc-1')]);
  });

  it("leaves the label alone for a Claude that is not the terminal's program", async () => {
    const hc = await fakeHc();
    const env = { HC_TERMINAL_ID: 't17', HC_TERMINAL_SOCKET: hc.path };

    // A probe's Claude, started below the agent's Claude, inherits its terminal.
    await hookSessionLabel(input, env, below('claude', [{ pid: 45, ppid: 40, command: 'zsh' }]));

    expect(hc.requests).toEqual([getOf('t17')]);
  });

  it('leaves the label alone when hc names no foreground program', async () => {
    const hc = await fakeHc(false, {});

    await hookSessionLabel(input, { HC_TERMINAL_ID: 't17', HC_TERMINAL_SOCKET: hc.path }, own);

    expect(hc.requests).toEqual([getOf('t17')]);
  });
});

describe('the Pi extension', () => {
  type Handler = (event: unknown, ctx: unknown) => Promise<void> | void;

  it('labels its hc terminal with the session file on each start or switch of a TUI session', async () => {
    const hc = await fakeHc();
    const handlers = new Map<string, Handler>();
    commsSession(
      { on: (event: string, handler: Handler) => void handlers.set(event, handler) },
      { HC_TERMINAL_ID: 't20', HC_TERMINAL_SOCKET: hc.path },
    );
    const start = handlers.get('session_start');
    const ctx = (file: string, mode = 'tui') => ({
      mode,
      sessionManager: { getSessionFile: () => file },
    });

    await start?.({ reason: 'startup' }, ctx('/home/me/.pi/agent/sessions/--x--/a.jsonl'));
    await start?.({ reason: 'new' }, ctx('/home/me/.pi/agent/sessions/--x--/b.jsonl'));
    await start?.({ reason: 'startup' }, ctx('/tmp/print.jsonl', 'print'));

    expect(hc.requests).toEqual([
      labelOf('t20', '/home/me/.pi/agent/sessions/--x--/a.jsonl'),
      labelOf('t20', '/home/me/.pi/agent/sessions/--x--/b.jsonl'),
    ]);
  });

  it('does nothing outside hc', () => {
    const handlers = new Map<string, Handler>();
    commsSession(
      { on: (event: string, handler: Handler) => void handlers.set(event, handler) },
      {},
    );

    expect(handlers.size).toBe(0);
  });
});
