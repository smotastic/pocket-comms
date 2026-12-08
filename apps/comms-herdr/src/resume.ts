// The pocket-resume mod: brings Claude Code back after a restart.
//
// herdr-core keeps terminals alive while the app is closed. After a reboot, a logout or a core
// restart, each lost terminal comes back as a shell in its last folder, at the same address, and
// the agent in it is gone. Every tick this mod records, for each terminal of a space that runs
// Claude Code, Claude's session id (Claude writes it to ~/.claude/sessions/<pid>.json), and types
// `claude --resume <id>` into the new shell of a lost terminal (`resume-model.ts`).
//
// The layout puts it in a 0 px block: it shows nothing. It looks only at this machine's terminals.
import { type AsyncContext, type Context, div, type Element, View } from 'gpui-kit';
import { checking, exec, hc, home, notify, readTextFile } from 'herdr';
import {
  dropOld,
  isShell,
  type Lease,
  type Records,
  resumeCommand,
  type SessionRecord,
  step,
  takeLease,
  TICK_MS,
  WARN_AFTER,
} from './resume-model.js';

interface Listed {
  readonly address: string;
  readonly state: string;
  readonly agent?: string | null;
}

interface Terminal {
  readonly address: string;
  readonly pid: number;
  readonly cwd?: string;
  readonly labels?: Record<string, string>;
  readonly foreground?: {
    readonly name: string;
    readonly pid: number;
    readonly argv?: ReadonlyArray<string>;
    readonly cwd?: string;
  } | null;
}

const load = (): Records => {
  try {
    const records: unknown = JSON.parse(localStorage.getItem('records') ?? '{}');
    return records !== null && typeof records === 'object' && !Array.isArray(records)
      ? (records as Records)
      : {};
  } catch {
    return {};
  }
};

const storedLease = (): Lease | null => {
  try {
    return JSON.parse(localStorage.getItem('lease') ?? 'null') as Lease | null;
  } catch {
    return null;
  }
};

const hcJson = async <T>(args: ReadonlyArray<string>): Promise<T> => {
  const r = await hc([...args, '--json']);
  if (r.code !== 0) throw new Error(r.stderr || `hc ${args.join(' ')} failed`);
  return JSON.parse(r.stdout) as T;
};

/** Claude's own record of a process: its session id and folder, or null. */
const claudeSession = async (
  pid: number,
): Promise<{ readonly sessionId: string; readonly cwd?: string } | null> => {
  try {
    const text = await readTextFile(`${home()}/.claude/sessions/${pid}.json`);
    const session = JSON.parse(text ?? 'null') as { sessionId?: string; cwd?: string } | null;
    return session?.sessionId ? { sessionId: session.sessionId, cwd: session.cwd } : null;
  } catch {
    return null;
  }
};

/** Claude keeps each session's log under its folder, with every non-alphanumeric as "-". */
const transcriptExists = async (cwd: string, session: string): Promise<boolean> => {
  try {
    const folder = cwd.replace(/[^A-Za-z0-9]/gu, '-');
    const path = `${home()}/.claude/projects/${folder}/${session}.jsonl`;
    return (await exec('test', ['-f', path])).code === 0;
  } catch {
    return false;
  }
};

export default class Resume extends View {
  private readonly id = Math.random().toString(36).slice(2);
  private busy = false;
  /** Failed looks in a row; the mod warns once when they reach WARN_AFTER. */
  private failures = 0;

  override init(_props: unknown, cx: AsyncContext): void {
    if (checking()) return;
    this.tick(cx);
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
  }

  /** True when this copy may act now. Another layout's copy can run for a moment in a switch. */
  private lease(): boolean {
    const lease = takeLease(storedLease(), this.id, Date.now());
    if (lease) localStorage.setItem('lease', JSON.stringify(lease));
    return lease !== null;
  }

  private tick(cx: Context): void {
    if (this.busy || !this.lease()) return;
    this.busy = true;
    cx.spawn(async () => {
      try {
        await this.scan();
        this.failures = 0;
      } catch (e) {
        this.failures++;
        if (this.failures === WARN_AFTER) {
          const message = e instanceof Error ? e.message : String(e);
          notify({ title: 'Agent sessions are not watched', body: message, level: 'warning' });
        }
      } finally {
        this.busy = false;
      }
    });
  }

  private async scan(): Promise<void> {
    const listed = await hcJson<{ terminals: ReadonlyArray<Listed> }>(['ls']);
    const now = Date.now();
    let records = load();
    const sends: Array<{ address: string; where: string; rec: SessionRecord }> = [];

    for (const listing of listed.terminals) {
      if (listing.state !== 'live') continue;
      if (listing.agent !== 'claude-code' && !records[listing.address]) continue;
      let t: Terminal;
      try {
        t = await hcJson<Terminal>(['get', listing.address]);
      } catch {
        continue;
      }
      if (!t.labels?.['herdr.space']) continue;
      const known = records[t.address];
      const rec = known ? { ...known, seen: now } : undefined;
      if (rec) records[t.address] = rec;
      const fg = t.foreground;
      if (!fg) continue;
      const session = isShell(fg.name) ? null : await claudeSession(fg.pid);
      const where = t.labels['where'] ?? t.address;
      const next = step({
        rec,
        terminalPid: t.pid,
        terminalCwd: t.cwd,
        foreground: fg,
        session,
        now,
      });
      if (next.kind === 'keep') records[t.address] = next.rec;
      else if (next.kind === 'forget') {
        if (next.failed && rec) {
          notify({
            title: 'Agent session did not resume',
            body: `${where}: claude --resume ${rec.session}`,
            level: 'warning',
          });
        }
        delete records[t.address];
      } else if (next.kind === 'resume') {
        if (await transcriptExists(next.rec.cwd, next.rec.session)) {
          records[t.address] = next.rec;
          sends.push({ address: t.address, where, rec: next.rec });
        } else delete records[t.address];
      }
    }

    records = dropOld(records, now);
    // Saved before typing, so a reload or a second copy never types the same resume again.
    localStorage.setItem('records', JSON.stringify(records));

    let resumed = 0;
    for (const { address, rec } of sends) {
      const r = await hc(['send', address, resumeCommand(rec)]);
      if (r.code === 0) resumed++;
      else {
        notify({
          title: 'Agent session did not resume',
          body: `${address}: ${r.stderr.trim()}`,
          level: 'warning',
        });
      }
    }
    if (resumed) {
      notify({
        title: `Resumed ${resumed} agent session${resumed === 1 ? '' : 's'}`,
        body: sends.map((s) => s.where).join('\n'),
        level: 'success',
        timeout: 6000,
      });
    }
  }

  override render(): Element {
    return div();
  }
}
