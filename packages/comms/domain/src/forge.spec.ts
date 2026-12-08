import { describe, expect, it } from 'vitest';
import { findForge, NO_LOGINS, sshHostName, type ForgeLogins } from './forge.js';

const logins = (partial: Partial<ForgeLogins>): ForgeLogins => ({ ...NO_LOGINS, ...partial });

const tea = {
  installed: true,
  logins: [{ name: 'local', url: 'http://git.home:3000', host: 'git.home', user: 'me' }],
};

describe('findForge', () => {
  it('knows github.com and gitlab.com by name, once their CLI is logged in', () => {
    expect(
      findForge(
        'github.com',
        logins({ gh: { installed: true, hosts: [{ host: 'github.com', user: 'me' }] } }),
      ),
    ).toEqual({ _tag: 'Found', forge: 'github', host: 'github.com', user: 'me' });
    expect(
      findForge(
        'gitlab.com',
        logins({ glab: { installed: true, hosts: [{ host: 'gitlab.com', user: 'you' }] } }),
      ),
    ).toEqual({ _tag: 'Found', forge: 'gitlab', host: 'gitlab.com', user: 'you' });
  });

  it('names the install command when the CLI of a known host is missing', () => {
    expect(findForge('github.com', NO_LOGINS)).toEqual({
      _tag: 'NoForge',
      host: 'github.com',
      reason: 'cli-missing',
      message:
        'github.com is GitHub, but gh is not installed on this machine. Install it: brew install gh',
    });
  });

  it('names the login command when the CLI of a known host has no login for it', () => {
    expect(findForge('gitlab.com', logins({ glab: { installed: true, hosts: [] } }))).toEqual({
      _tag: 'NoForge',
      host: 'gitlab.com',
      reason: 'not-logged-in',
      message:
        'gitlab.com is GitLab, but glab has no login for it. Log in: glab auth login --hostname gitlab.com',
    });
  });

  it('finds another host by the CLI that has a login for it, in the order tea, gh, glab', () => {
    expect(findForge('git.home', logins({ tea }))).toEqual({
      _tag: 'Found',
      forge: 'gitea',
      host: 'git.home',
      user: 'me',
      login: 'local',
      url: 'http://git.home:3000',
    });
    expect(
      findForge(
        'ghe.work',
        logins({ gh: { installed: true, hosts: [{ host: 'ghe.work', user: 'u' }] } }),
      ),
    ).toMatchObject({ _tag: 'Found', forge: 'github', host: 'ghe.work' });
    expect(
      findForge(
        'git.home',
        logins({ tea, glab: { installed: true, hosts: [{ host: 'git.home', user: 'x' }] } }),
      ),
    ).toMatchObject({ forge: 'gitea' });
  });

  it('matches hosts without regard to case', () => {
    expect(findForge('GIT.HOME', logins({ tea }))).toMatchObject({
      _tag: 'Found',
      host: 'git.home',
    });
  });

  it('names every login command for a host no CLI knows', () => {
    expect(findForge('code.example', NO_LOGINS)).toEqual({
      _tag: 'NoForge',
      host: 'code.example',
      reason: 'unknown-host',
      message:
        'No forge CLI on this machine has a login for code.example. Log in the CLI of its forge: tea login add --url https://code.example, gh auth login --hostname code.example or glab auth login --hostname code.example',
    });
  });
});

describe('sshHostName', () => {
  it('reads the host name of `ssh -G`, in lower case', () => {
    expect(sshHostName('user git\nhostname LocalHost\nport 2222\n')).toBe('localhost');
  });

  it('is none when the output names no host', () => {
    expect(sshHostName('port 22\n')).toBeUndefined();
  });
});
