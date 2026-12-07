import { describe, expect, it } from 'vitest';
import { hooksFileFor, withoutCommsHooks } from './agents.js';

const comms = (path = '/home/me/pocket-cloud-data/pocket-comms/current') => ({
  type: 'command',
  command: `node "${path}/apps/comms-server/dist/claude-hook.js"`,
});
const herdr = {
  type: 'command',
  command: 'bash "$HOME/.claude/hooks/herdr-agent-state.sh" session',
};

describe('withoutCommsHooks', () => {
  it('removes only the hook entries that call claude-hook.js, and the groups they empty', () => {
    const settings = {
      model: 'opus',
      hooks: {
        SessionStart: [{ matcher: 'startup', hooks: [herdr] }, { hooks: [comms()] }],
        PreToolUse: [{ matcher: 'AskUserQuestion', hooks: [comms()] }],
        Stop: [{ hooks: [comms(), herdr] }],
      },
    };

    expect(withoutCommsHooks(settings)).toEqual({
      removed: 3,
      settings: {
        model: 'opus',
        hooks: {
          SessionStart: [{ matcher: 'startup', hooks: [herdr] }],
          Stop: [{ hooks: [herdr] }],
        },
      },
    });
  });

  it('drops the hooks key when nothing is left in it', () => {
    expect(withoutCommsHooks({ hooks: { Stop: [{ hooks: [comms()] }] } })).toEqual({
      removed: 1,
      settings: {},
    });
  });

  it('changes nothing without such entries, or without hooks', () => {
    const settings = { hooks: { SessionStart: [{ hooks: [herdr] }] } };
    expect(withoutCommsHooks(settings)).toEqual({ removed: 0, settings });
    expect(withoutCommsHooks({ model: 'opus' })).toEqual({
      removed: 0,
      settings: { model: 'opus' },
    });
  });

  it('refuses a value that is no settings object', () => {
    expect(withoutCommsHooks([])).toBeUndefined();
    expect(withoutCommsHooks('text')).toBeUndefined();
  });
});

describe('hooksFileFor', () => {
  it('writes the install folder into every hook, JSON-escaped', () => {
    const template = JSON.stringify({
      hooks: { Stop: [{ hooks: [{ type: 'command', command: 'f="__INSTALL_DIR__/current/x"' }] }] },
    });
    const text = hooksFileFor(template, '/home/me/my "comms"');
    expect(JSON.parse(text).hooks.Stop[0].hooks[0].command).toBe(
      'f="/home/me/my "comms"/current/x"',
    );
    expect(text).not.toContain('__INSTALL_DIR__');
  });
});
