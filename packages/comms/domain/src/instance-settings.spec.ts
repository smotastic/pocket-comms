import { describe, expect, it } from '@effect/vitest';
import * as Result from 'effect/Result';
import {
  forgeHostOf,
  INSTANCE_SETTINGS,
  instanceSettingsOf,
  missionBotTokenOf,
  settingOf,
  validateForgeHost,
  validateSetting,
  type InstanceSettingKey,
} from './instance-settings.js';

const valid = (key: InstanceSettingKey, value: string) => {
  const result = validateSetting(key, value);
  if (Result.isFailure(result)) throw new Error(result.failure.issues[0]?.message);
  return result.success;
};

const issueOf = (key: InstanceSettingKey, value: string) => {
  const result = validateSetting(key, value);
  return Result.isFailure(result) ? result.failure.issues : [];
};

describe('INSTANCE_SETTINGS', () => {
  it('names every environment setting the server read before, but the bootstrap ones', () => {
    expect(
      INSTANCE_SETTINGS.map((setting) => setting.envName)
        .slice()
        .sort(),
    ).toEqual(
      [
        'COMMS_AGENT_ARGS',
        'COMMS_ALLOWED_LOGIN',
        'COMMS_BRAINSTORM_API_KEY',
        'COMMS_BRAINSTORM_MODEL',
        'COMMS_BRAINSTORM_PI_AUTH_FILE',
        'COMMS_BRAINSTORM_PROVIDER',
        'COMMS_BRAINSTORM_THINKING',
        'COMMS_DATABASE_URL',
        'COMMS_FLIGHT_ARCHIVE',
        'COMMS_GITEA_HOSTS',
        'COMMS_GITEA_TOKEN',
        'COMMS_GITEA_URL',
        'COMMS_MULTIPLEXER',
        'COMMS_PORT',
        'COMMS_PROJECTS_ROOT',
        'COMMS_SEED_EXCLUDE',
        'COMMS_SPEECH_MODEL',
        'COMMS_SPEECH_URL',
        'COMMS_WORKTREES_DIR',
        'HC_SOCKET',
        'HERDR_SOCKET_PATH',
      ]
        .slice()
        .sort(),
    );
  });

  it('marks the secrets and the settings that need a restart', () => {
    const secrets = INSTANCE_SETTINGS.filter((setting) => setting.secret).map((s) => s.key);
    expect(secrets.slice().sort()).toEqual(
      ['brainstormApiKey', 'databaseUrl', 'giteaToken'].slice().sort(),
    );
    const restart = INSTANCE_SETTINGS.filter((setting) => setting.needsRestart).map((s) => s.key);
    expect(restart.slice().sort()).toEqual(['databaseUrl', 'port'].slice().sort());
  });
});

describe('validateSetting', () => {
  it('takes a port from 1 to 65535 and names the setting otherwise', () => {
    expect(valid('port', ' 4410 ')).toBe('4410');
    expect(issueOf('port', '0')).toEqual([
      { field: 'port', message: 'Give a port number from 1 to 65535.' },
    ]);
    expect(issueOf('port', '70000')).toHaveLength(1);
    expect(issueOf('port', 'abc')).toHaveLength(1);
  });

  it('takes an http or https URL only', () => {
    expect(valid('giteaUrl', 'http://localhost:3000/')).toBe('http://localhost:3000');
    expect(issueOf('giteaUrl', 'gitea:smotastic')).toHaveLength(1);
    expect(issueOf('speechUrl', 'ftp://host')).toHaveLength(1);
  });

  it('takes a PostgreSQL URL as the database URL', () => {
    expect(valid('databaseUrl', 'postgres://comms:pw@127.0.0.1:4411/comms')).toBe(
      'postgres://comms:pw@127.0.0.1:4411/comms',
    );
    expect(issueOf('databaseUrl', 'http://host/db')).toEqual([
      {
        field: 'databaseUrl',
        message: 'Give a PostgreSQL URL, such as postgres://comms:<password>@127.0.0.1:5432/comms.',
      },
    ]);
  });

  it('takes an absolute path only for a folder or a file', () => {
    expect(valid('projectsFolder', '/home/me/projects/')).toBe('/home/me/projects');
    expect(issueOf('worktreesFolder', '~/worktrees')).toHaveLength(1);
    expect(issueOf('herdrSocket', 'relative.sock')).toHaveLength(1);
  });

  it('takes only the values of a choice', () => {
    expect(valid('multiplexer', 'hc')).toBe('hc');
    expect(issueOf('multiplexer', 'tmux')).toEqual([
      { field: 'multiplexer', message: 'Choose one of: herdr, hc.' },
    ]);
    expect(valid('brainstormThinking', 'xhigh')).toBe('xhigh');
  });

  it('takes a Tailscale login with a user name', () => {
    expect(valid('allowedLogin', 'smotastic@')).toBe('smotastic@');
    expect(valid('allowedLogin', 'smotastic@github')).toBe('smotastic@github');
    expect(issueOf('allowedLogin', '@github')).toHaveLength(1);
    expect(issueOf('allowedLogin', 'smotastic')).toHaveLength(1);
  });

  it('cleans a comma list and a space list', () => {
    expect(valid('giteaHosts', ' gitea , git.home ,')).toBe('gitea,git.home');
    expect(valid('agentArguments', '  --model   opus ')).toBe('--model opus');
  });

  it('refuses an empty value: an empty setting is removed, not saved', () => {
    expect(issueOf('speechModel', '   ')).toHaveLength(1);
  });
});

describe('instanceSettingsOf', () => {
  const home = '/home/me';

  it('fills the defaults below the home folder', () => {
    const settings = instanceSettingsOf({}, {}, home);
    expect(settings).toMatchObject({
      port: 4410,
      allowedLogin: undefined,
      multiplexer: 'herdr',
      herdrSocket: '/home/me/.config/herdr/herdr.sock',
      hcSocket: '/home/me/.local/state/herdr-core/default/default.sock',
      projectsFolder: '/home/me/Development/projects',
      worktreesFolder: '/home/me/.herdr/worktrees',
      agentArguments: [],
      giteaUrl: undefined,
      giteaHosts: ['gitea'],
      seedExclusions: [],
      brainstormThinking: 'off',
      piCredentialFile: '/home/me/.pi/agent/auth.json',
    });
  });

  it('reads the stored values and the secrets', () => {
    const settings = instanceSettingsOf(
      { port: '4500', multiplexer: 'hc', agentArguments: '--a --b', seedExclusions: 'x,y' },
      { giteaToken: 'secret' },
      home,
    );
    expect(settings.port).toBe(4500);
    expect(settings.multiplexer).toBe('hc');
    expect(settings.agentArguments).toEqual(['--a', '--b']);
    expect(settings.seedExclusions).toEqual(['x', 'y']);
    expect(settings.giteaToken).toBe('secret');
  });

  it('reads the mission bot tokens per forge host', () => {
    const settings = instanceSettingsOf({}, {}, home, { localhost: 'bot' });
    expect(settings.missionBotTokens).toEqual({ localhost: 'bot' });
    expect(instanceSettingsOf({}, {}, home).missionBotTokens).toEqual({});
  });

  it('uses the default for a stored value that does not validate', () => {
    expect(instanceSettingsOf({ port: 'abc', multiplexer: 'tmux' }, {}, home)).toMatchObject({
      port: 4410,
      multiplexer: 'herdr',
    });
  });
});

describe('settingOf', () => {
  it('finds a setting by its key', () => {
    expect(settingOf('port')).toMatchObject({ group: 'access', envName: 'COMMS_PORT' });
  });
});

describe('validateForgeHost', () => {
  it('takes a host name, lowercased and trimmed', () => {
    expect(validateForgeHost(' GitHub.com ')).toEqual(Result.succeed('github.com'));
    expect(validateForgeHost('localhost')).toEqual(Result.succeed('localhost'));
    expect(validateForgeHost('git.home-lab.example')).toEqual(
      Result.succeed('git.home-lab.example'),
    );
  });

  it('refuses anything that is not a host name, and names the host', () => {
    for (const raw of ['', 'http://github.com', 'github.com:22', 'a b', '-x.com', 'x..com']) {
      const result = validateForgeHost(raw);
      expect(Result.isFailure(result) ? result.failure.issues[0]?.field : 'none').toBe('host');
    }
  });
});

describe('forgeHostOf', () => {
  it('is the host name of a forge URL, without its port', () => {
    expect(forgeHostOf('http://localhost:3000')).toBe('localhost');
    expect(forgeHostOf('https://Git.Example.com/sub')).toBe('git.example.com');
  });

  it('is none without a URL or for one that does not read', () => {
    expect(forgeHostOf(undefined)).toBeUndefined();
    expect(forgeHostOf('not a url')).toBeUndefined();
  });
});

describe('missionBotTokenOf', () => {
  it("is the bot token of the forge URL's host", () => {
    const settings = instanceSettingsOf({ giteaUrl: 'http://localhost:3000' }, {}, '/home/me', {
      localhost: 'bot',
      'github.com': 'other',
    });
    expect(missionBotTokenOf(settings)).toBe('bot');
  });

  it('is none without a forge URL or without a token for its host', () => {
    expect(
      missionBotTokenOf(instanceSettingsOf({}, {}, '/h', { localhost: 'bot' })),
    ).toBeUndefined();
    expect(
      missionBotTokenOf(instanceSettingsOf({ giteaUrl: 'http://git.home' }, {}, '/h', {})),
    ).toBeUndefined();
  });
});
