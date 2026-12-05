/**
 * Tells hc which session an agent works in (spec 033, requirement 9): the agent's hc terminal
 * gets the label `comms.session`, which the server reads to find the agent's session file. The
 * Claude hook (`claude-hook.ts`) and the Pi extension (`pi-extension.ts`) call it when a session
 * starts, resumes or is cleared. hc gives every program it runs `HC_TERMINAL_ID` and
 * `HC_TERMINAL_SOCKET`; outside hc nothing happens. A Claude started below the agent's own, such
 * as a probe from its Bash tool, inherits both, so the Claude hook labels only for the terminal's
 * foreground program.
 *
 * Node built-ins only, so it runs from the built release alone, and it never fails or waits long:
 * the agent goes on regardless.
 */
import { execFile } from 'node:child_process';
import { createConnection } from 'node:net';

const SESSION = /^[A-Za-z0-9-]{1,128}$/u;

/** The session a Claude `SessionStart` hook input names, when it is one with a valid id. */
export const sessionStartOf = (input: string): string | undefined => {
  try {
    const parsed: unknown = JSON.parse(input);
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    if (Reflect.get(parsed, 'hook_event_name') !== 'SessionStart') return undefined;
    const session: unknown = Reflect.get(parsed, 'session_id');
    return typeof session === 'string' && SESSION.test(session) ? session : undefined;
  } catch {
    return undefined;
  }
};

// Sends one request to hc; resolves with its result, or with none on any error or after `limitMs`.
const ask = (path: string, method: string, params: unknown, limitMs: number): Promise<unknown> =>
  new Promise((resolve) => {
    const socket = createConnection(path);
    let buffer = '';
    const done = (result?: unknown) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(result);
    };
    const timer = setTimeout(done, limitMs);
    socket.setEncoding('utf8');
    socket.on('connect', () => {
      socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })}\n`);
    });
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      const end = buffer.indexOf('\n');
      if (end < 0) return;
      try {
        const answer: unknown = JSON.parse(buffer.slice(0, end));
        done(
          typeof answer === 'object' && answer !== null ? Reflect.get(answer, 'result') : undefined,
        );
      } catch {
        done();
      }
    });
    socket.on('error', () => done());
    socket.on('close', () => done());
  });

/** Sets the label on the terminal; resolves on hc's answer, on any error, or after `limitMs`. */
export const labelSession = async ({
  socket,
  terminal,
  session,
  limitMs = 2_000,
}: {
  readonly socket: string;
  readonly terminal: string;
  readonly session: string;
  readonly limitMs?: number;
}): Promise<void> => {
  await ask(socket, 'terminal.label', { terminal, labels: { 'comms.session': session } }, limitMs);
};

// The process id of the terminal's foreground program, as hc names it.
const foregroundOf = async (socket: string, terminal: string, limitMs: number) => {
  const result = await ask(socket, 'terminal.get', { terminal }, limitMs);
  const foreground =
    typeof result === 'object' && result !== null ? Reflect.get(result, 'foreground') : undefined;
  const pid: unknown =
    typeof foreground === 'object' && foreground !== null
      ? Reflect.get(foreground, 'pid')
      : undefined;
  return typeof pid === 'number' ? pid : undefined;
};

/** A running process: its id, its parent's id and its command. */
export interface ProcessRow {
  readonly pid: number;
  readonly ppid: number;
  readonly command: string;
}

/**
 * Whether a hook started below process `start` belongs to the terminal's foreground program: the
 * nearest process above it with the program's command must be the program itself. A Claude
 * started below the agent's own, such as a probe from its Bash tool, has that command too and is
 * nearer, however many shells or wrappers lie between.
 */
export const ownsTerminal = (
  processes: ReadonlyArray<ProcessRow>,
  start: number,
  foreground: number,
): boolean => {
  const byPid = new Map(processes.map((row) => [row.pid, row]));
  const program = byPid.get(foreground)?.command;
  if (program === undefined) return false;
  let pid = start;
  // A process tree has no cycles, but a short table must not loop: a chain is never this long.
  for (let step = 0; step < 64; step += 1) {
    const row = byPid.get(pid);
    if (row === undefined) return false;
    if (row.command === program) return row.pid === foreground;
    pid = row.ppid;
  }
  return false;
};

/** Parses `ps -A -o pid=,ppid=,comm=`; lines it cannot read are left out. */
export const parseProcesses = (text: string): ReadonlyArray<ProcessRow> =>
  text.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/u.exec(line);
    return match?.[1] === undefined || match[2] === undefined || match[3] === undefined
      ? []
      : [{ pid: Number(match[1]), ppid: Number(match[2]), command: match[3] }];
  });

/** Every running process, as `ps` lists it; none when `ps` fails. */
export const runningProcesses = (limitMs = 1_000): Promise<ReadonlyArray<ProcessRow>> =>
  new Promise((resolve) => {
    execFile('ps', ['-A', '-o', 'pid=,ppid=,comm='], { timeout: limitMs }, (error, stdout) => {
      resolve(error ? [] : parseProcesses(stdout));
    });
  });

/** The terminal and socket of the hc terminal a program runs in, or none outside hc. */
export const hcTerminalOf = (
  env: Readonly<Record<string, string | undefined>>,
): { readonly terminal: string; readonly socket: string } | undefined => {
  const terminal = env['HC_TERMINAL_ID'];
  const socket = env['HC_TERMINAL_SOCKET'];
  return terminal === undefined || terminal === '' || socket === undefined || socket === ''
    ? undefined
    : { terminal, socket };
};

/**
 * What the Claude hook does for hc: label the terminal on a `SessionStart` of its foreground
 * program, within `limitMs` in all. `processes` lists the running processes.
 */
export const hookSessionLabel = async (
  input: string,
  env: Readonly<Record<string, string | undefined>>,
  processes: () => Promise<ReadonlyArray<ProcessRow>> = runningProcesses,
  limitMs = 2_000,
): Promise<void> => {
  const where = hcTerminalOf(env);
  const session = sessionStartOf(input);
  if (where === undefined || session === undefined) return;
  const deadline = Date.now() + limitMs;
  const [foreground, rows] = await Promise.all([
    foregroundOf(where.socket, where.terminal, limitMs),
    processes(),
  ]);
  if (foreground === undefined || !ownsTerminal(rows, process.ppid, foreground)) return;
  const left = deadline - Date.now();
  if (left > 0) await labelSession({ ...where, session, limitMs: left });
};
