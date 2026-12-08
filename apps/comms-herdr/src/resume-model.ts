// The resume logic of the pocket-resume mod: it brings Claude Code back into a terminal that a
// restart gave a new shell.
//
// While Claude runs in a terminal, the mod keeps a record: Claude's session id and the pid of the
// terminal's root process. When the terminal later shows a root shell with another pid, the
// terminal was lost and started again: the mod types `claude --resume <id>` into it. When the same
// root shell shows again, the person quit Claude, and the mod forgets the record.

/** How often the mod looks at the terminals. */
export const TICK_MS = 10_000;
/** A new shell must stay in front this long before the mod types into it. */
export const SETTLE_MS = 4_000;
/** How long a sent resume may take to show Claude before the mod gives up on it. */
export const PATIENCE_MS = 60_000;
/** A record whose terminal was not live this long is dropped. */
export const FORGET_MS = 7 * 24 * 3600 * 1000;
/** Failed looks in a row before the mod warns: herdr-core restarting fails a few on its own. */
export const WARN_AFTER = 3;
/** Only one copy of the mod acts: it holds the lease and renews it every tick. */
export const LEASE_MS = 3 * TICK_MS;

const SHELLS = new Set(['zsh', 'bash', 'fish', 'sh', 'dash', 'ksh', 'nu', 'login']);
/** Claude flags that go again into the resume command. A task argument never does. */
const FLAGS = new Set([
  '--dangerously-skip-permissions',
  '--allow-dangerously-skip-permissions',
  '--verbose',
  '--chrome',
  '--ide',
]);
const VALUE_FLAGS = new Set([
  '--model',
  '--permission-mode',
  '--agent',
  '--add-dir',
  '--settings',
  '--mcp-config',
  '--fallback-model',
]);

/** What the mod knows of one terminal that ran Claude. */
export interface SessionRecord {
  readonly session: string;
  readonly cwd: string;
  readonly argv: ReadonlyArray<string>;
  /** The pid of the terminal's root process while Claude ran. */
  readonly root: number;
  readonly seen: number;
  /** When the resume was typed. */
  readonly sent?: number;
  /** A new root shell, and since when it shows. */
  readonly shell?: number;
  readonly since?: number;
}

export type Records = Record<string, SessionRecord>;

export interface Lease {
  readonly id: string;
  readonly at: number;
}

export const isShell = (name: string | undefined | null): boolean =>
  SHELLS.has(String(name ?? '').replace(/^-/u, ''));

/** The flags of the first command that the resumed session keeps. */
export const keptFlags = (argv: ReadonlyArray<string> | undefined): Array<string> => {
  const args = argv ?? [];
  const out: Array<string> = [];
  for (let i = 1; i < args.length; i++) {
    const arg = args[i] ?? '';
    const name = arg.split('=', 1)[0] ?? '';
    if (FLAGS.has(arg)) out.push(arg);
    else if (VALUE_FLAGS.has(name) && arg.includes('=')) out.push(arg);
    else if (VALUE_FLAGS.has(arg) && i + 1 < args.length) out.push(arg, args[++i] ?? '');
  }
  return out;
};

/** A word for the shell: as it is when it is plain, else in single quotes. */
export const quote = (word: string): string =>
  /^[\w@%+=:,./-]+$/u.test(word) ? word : `'${word.replace(/'/gu, `'\\''`)}'`;

/** The command the mod types into the new shell. */
export const resumeCommand = (rec: SessionRecord): string =>
  [
    'cd',
    quote(rec.cwd),
    '&&',
    'claude',
    ...keptFlags(rec.argv).map(quote),
    '--resume',
    quote(rec.session),
  ].join(' ');

/** The lease this copy holds after it asks at `now`, or null while another copy holds it. */
export const takeLease = (stored: Lease | null, id: string, now: number): Lease | null =>
  stored && stored.id !== id && now - stored.at < LEASE_MS ? null : { id, at: now };

/** Drops the records not seen for FORGET_MS. */
export const dropOld = (records: Readonly<Records>, now: number): Records =>
  Object.fromEntries(Object.entries(records).filter(([, rec]) => now - rec.seen <= FORGET_MS));

export interface StepFacts {
  readonly rec: SessionRecord | undefined;
  /** The pid of the terminal's root process. */
  readonly terminalPid: number;
  /** The terminal's own folder, the last place to look for Claude's folder. */
  readonly terminalCwd?: string;
  /** The program in front of the terminal. */
  readonly foreground: {
    readonly name: string;
    readonly pid: number;
    readonly argv?: ReadonlyArray<string>;
    readonly cwd?: string;
  };
  /** Claude's own record of the program in front, when it is Claude. */
  readonly session: { readonly sessionId: string; readonly cwd?: string } | null;
  readonly now: number;
}

export type Step =
  | { readonly kind: 'skip' }
  | { readonly kind: 'keep'; readonly rec: SessionRecord }
  | { readonly kind: 'forget'; readonly failed: boolean }
  /** Type the resume, once Claude's log of the session is found. */
  | { readonly kind: 'resume'; readonly rec: SessionRecord };

/** What the mod does with one terminal at one look. */
export const step = ({
  rec,
  terminalPid,
  terminalCwd,
  foreground,
  session,
  now,
}: StepFacts): Step => {
  if (session) {
    return {
      kind: 'keep',
      rec: {
        session: session.sessionId,
        cwd: session.cwd || foreground.cwd || terminalCwd || '',
        argv: foreground.argv ?? [],
        root: terminalPid,
        seen: now,
      },
    };
  }
  if (!rec || foreground.pid !== terminalPid || !isShell(foreground.name)) return { kind: 'skip' };
  // The terminal shows its root shell.
  if (rec.root === terminalPid) {
    if (rec.sent !== undefined && now - rec.sent < PATIENCE_MS) return { kind: 'skip' };
    return { kind: 'forget', failed: rec.sent !== undefined };
  }
  // A new root shell: the terminal was lost. Wait until the shell settles.
  if (rec.shell !== terminalPid)
    return { kind: 'keep', rec: { ...rec, shell: terminalPid, since: now } };
  if (now - (rec.since ?? now) < SETTLE_MS) return { kind: 'skip' };
  return { kind: 'resume', rec: { ...rec, root: terminalPid, sent: now } };
};
