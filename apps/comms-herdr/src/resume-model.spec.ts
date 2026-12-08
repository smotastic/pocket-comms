import { describe, expect, it } from 'vitest';
import {
  dropOld,
  FORGET_MS,
  isShell,
  keptFlags,
  LEASE_MS,
  PATIENCE_MS,
  quote,
  type SessionRecord,
  resumeCommand,
  SETTLE_MS,
  step,
  takeLease,
} from './resume-model.js';

describe('isShell', () => {
  it('knows shells, also as login shells', () => {
    expect(isShell('zsh')).toBe(true);
    expect(isShell('-zsh')).toBe(true);
    expect(isShell('claude')).toBe(false);
    expect(isShell(undefined)).toBe(false);
  });
});

describe('keptFlags', () => {
  it('keeps the known flags and their values, never a task argument', () => {
    expect(
      keptFlags([
        'claude',
        '--dangerously-skip-permissions',
        '--model',
        'opus',
        '--permission-mode=plan',
        '--unknown',
        'fix the bug',
      ]),
    ).toEqual(['--dangerously-skip-permissions', '--model', 'opus', '--permission-mode=plan']);
  });

  it('drops a value flag at the end without its value', () => {
    expect(keptFlags(['claude', '--model'])).toEqual([]);
  });
});

describe('quote', () => {
  it('leaves a plain word and quotes the rest for the shell', () => {
    expect(quote('/Users/me/app')).toBe('/Users/me/app');
    expect(quote("it's here")).toBe(`'it'\\''s here'`);
  });
});

describe('resumeCommand', () => {
  it('changes to the folder and resumes the session with the kept flags', () => {
    expect(
      resumeCommand({
        session: 'abc',
        cwd: '/my app',
        argv: ['claude', '--verbose', 'task'],
        root: 1,
        seen: 0,
      }),
    ).toBe("cd '/my app' && claude --verbose --resume abc");
  });
});

describe('takeLease', () => {
  it('takes a free or old lease and refuses one another copy holds', () => {
    expect(takeLease(null, 'me', 100)).toEqual({ id: 'me', at: 100 });
    expect(takeLease({ id: 'other', at: 100 }, 'me', 100 + LEASE_MS - 1)).toBeNull();
    expect(takeLease({ id: 'other', at: 100 }, 'me', 100 + LEASE_MS)).toEqual({
      id: 'me',
      at: 100 + LEASE_MS,
    });
    expect(takeLease({ id: 'me', at: 100 }, 'me', 200)).toEqual({ id: 'me', at: 200 });
  });
});

describe('step', () => {
  const now = 1_000_000;
  const rec: SessionRecord = { session: 's1', cwd: '/w', argv: ['claude'], root: 10, seen: 0 };
  const shell = (pid: number) => ({ name: 'zsh', pid });

  it('records Claude while it runs', () => {
    expect(
      step({
        rec: undefined,
        terminalPid: 10,
        foreground: { name: 'claude', pid: 11, argv: ['claude'], cwd: '/w' },
        session: { sessionId: 's1', cwd: '/w' },
        now,
      }),
    ).toEqual({
      kind: 'keep',
      rec: { session: 's1', cwd: '/w', argv: ['claude'], root: 10, seen: now },
    });
  });

  it("falls back to the terminal's folder when Claude and the program name none", () => {
    const next = step({
      rec: undefined,
      terminalPid: 10,
      terminalCwd: '/term',
      foreground: { name: 'claude', pid: 11 },
      session: { sessionId: 's1' },
      now,
    });
    expect(next).toMatchObject({ kind: 'keep', rec: { cwd: '/term' } });
  });

  it('does nothing without a record or while a program other than the root shell shows', () => {
    expect(
      step({ rec: undefined, terminalPid: 10, foreground: shell(10), session: null, now }),
    ).toEqual({ kind: 'skip' });
    expect(
      step({ rec, terminalPid: 10, foreground: { name: 'vim', pid: 12 }, session: null, now }),
    ).toEqual({ kind: 'skip' });
  });

  it('forgets the record when the same root shell shows again: the person quit Claude', () => {
    expect(step({ rec, terminalPid: 10, foreground: shell(10), session: null, now })).toEqual({
      kind: 'forget',
      failed: false,
    });
  });

  it('waits for a sent resume, then forgets it as failed', () => {
    const sent = { ...rec, sent: now - PATIENCE_MS + 1 };
    expect(step({ rec: sent, terminalPid: 10, foreground: shell(10), session: null, now })).toEqual(
      { kind: 'skip' },
    );
    const late = { ...rec, sent: now - PATIENCE_MS };
    expect(step({ rec: late, terminalPid: 10, foreground: shell(10), session: null, now })).toEqual(
      { kind: 'forget', failed: true },
    );
  });

  it('waits for a new root shell to settle, then resumes in it', () => {
    const first = step({ rec, terminalPid: 20, foreground: shell(20), session: null, now });
    expect(first).toEqual({ kind: 'keep', rec: { ...rec, shell: 20, since: now } });
    const settling = { ...rec, shell: 20, since: now - SETTLE_MS + 1 };
    expect(
      step({ rec: settling, terminalPid: 20, foreground: shell(20), session: null, now }),
    ).toEqual({ kind: 'skip' });
    const settled = { ...rec, shell: 20, since: now - SETTLE_MS };
    expect(
      step({ rec: settled, terminalPid: 20, foreground: shell(20), session: null, now }),
    ).toEqual({ kind: 'resume', rec: { ...settled, root: 20, sent: now } });
  });
});

describe('dropOld', () => {
  it('drops the records not seen for a week', () => {
    const now = FORGET_MS + 10;
    const rec = (seen: number): SessionRecord => ({
      session: 's',
      cwd: '/',
      argv: [],
      root: 1,
      seen,
    });
    expect(Object.keys(dropOld({ a: rec(9), b: rec(10) }, now))).toEqual(['b']);
  });
});
