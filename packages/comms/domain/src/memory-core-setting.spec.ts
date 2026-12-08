import { describe, expect, it } from '@effect/vitest';
import * as Result from 'effect/Result';
import {
  commitAuthor,
  gitUsername,
  isSameRepository,
  LOCAL_AUTHOR,
  parseRepositoryUrl,
  validateLocalSetting,
  validateMemoryCoreSetting,
} from './memory-core-setting.js';

const issuesOf = <A, E extends { readonly issues: ReadonlyArray<{ readonly field: string }> }>(
  result: Result.Result<A, E>,
) => (Result.isFailure(result) ? result.failure.issues.map((issue) => issue.field) : []);

const address = (host: 'gitea' | 'github' | 'gitlab', url: string) => {
  const result = parseRepositoryUrl(host, url);
  if (Result.isFailure(result)) throw new Error(result.failure.issues[0]?.message);
  return result.success;
};

describe('parseRepositoryUrl', () => {
  it('reads a github.com repository with its API on api.github.com', () => {
    expect(address('github', ' https://github.com/smotastic/memory-core.git ')).toEqual({
      server: 'https://github.com',
      serverHost: 'github.com',
      path: 'smotastic/memory-core',
      apiBase: 'https://api.github.com',
      cloneUrl: 'https://github.com/smotastic/memory-core.git',
    });
  });

  it('reads GitHub Enterprise with its API below /api/v3', () => {
    expect(address('github', 'https://git.example.com/team/notes').apiBase).toBe(
      'https://git.example.com/api/v3',
    );
  });

  it('reads the app Gitea over HTTP with a port, without .git and with a trailing slash', () => {
    expect(address('gitea', 'http://localhost:3000/smotastic/memory-core/')).toEqual({
      server: 'http://localhost:3000',
      serverHost: 'localhost:3000',
      path: 'smotastic/memory-core',
      apiBase: 'http://localhost:3000/api/v1',
      cloneUrl: 'http://localhost:3000/smotastic/memory-core.git',
    });
  });

  it('reads a self-hosted GitLab project in subgroups', () => {
    const gitlab = address('gitlab', 'https://gitlab.example.com/home/infra/memory-core.git');
    expect(gitlab.path).toBe('home/infra/memory-core');
    expect(gitlab.apiBase).toBe('https://gitlab.example.com/api/v4');
  });

  it('refuses subgroups on GitHub and Gitea, which have none', () => {
    expect(issuesOf(parseRepositoryUrl('github', 'https://github.com/a/b/c'))).toEqual(['url']);
    expect(issuesOf(parseRepositoryUrl('gitea', 'https://gitea.example.com/a/b/c'))).toEqual([
      'url',
    ]);
  });

  it.each([
    'git@github.com:smotastic/memory-core.git',
    'ssh://git@github.com/smotastic/memory-core.git',
    'https://github.com/smotastic',
    'https://github.com/',
    'https://github.com/smotastic/memory-core?tab=readme',
    'https://github.com/smotastic/../memory-core',
    'not a url',
    '',
  ])('refuses %j', (url) => {
    expect(issuesOf(parseRepositoryUrl('github', url))).toEqual(['url']);
  });

  it('refuses a user name or a password in the URL, so the token is never kept in it', () => {
    const result = parseRepositoryUrl('github', 'https://x-access-token:ghp_1@github.com/a/b.git');
    expect(issuesOf(result)).toEqual(['url']);
    expect(Result.isFailure(result) && result.failure.issues[0]?.message).not.toContain('ghp_1');
  });
});

describe('validateMemoryCoreSetting', () => {
  const facts = { appGiteaUrl: 'http://localhost:3000', missionBot: true };

  it('accepts a GitHub repository with a token', () => {
    const result = validateMemoryCoreSetting(
      { host: 'github', url: 'https://github.com/a/b.git', access: 'token' },
      facts,
    );
    expect(Result.isSuccess(result) && result.success.setting).toEqual({
      host: 'github',
      url: 'https://github.com/a/b.git',
      access: 'token',
    });
  });

  it('accepts the mission bot for a repository on the app Gitea', () => {
    const result = validateMemoryCoreSetting(
      {
        host: 'gitea',
        url: 'http://localhost:3000/smotastic/memory-core.git',
        access: 'mission-bot',
      },
      { appGiteaUrl: 'http://localhost:3000/', missionBot: true },
    );
    expect(Result.isSuccess(result)).toBe(true);
  });

  it('names every field that fails at once', () => {
    expect(
      issuesOf(validateMemoryCoreSetting({ host: 'svn', url: 'x', access: 'key' }, facts)),
    ).toEqual(['host', 'url', 'access']);
  });

  it.each([
    ['another host', 'github', 'https://github.com/a/b', facts],
    ['another Gitea server', 'gitea', 'https://gitea.example.com/a/b', facts],
    ['an instance without Gitea', 'gitea', 'http://localhost:3000/a/b', { missionBot: true }],
    [
      'an instance without a mission bot',
      'gitea',
      'http://localhost:3000/a/b',
      { appGiteaUrl: 'http://localhost:3000', missionBot: false },
    ],
  ] as const)('refuses the mission bot for %s', (_, host, url, given) => {
    const result = validateMemoryCoreSetting({ host, url, access: 'mission-bot' }, given);
    expect(issuesOf(result)).toEqual(['access']);
  });
});

describe('validateLocalSetting', () => {
  it('accepts the local access alone', () => {
    const result = validateLocalSetting({});
    expect(Result.isSuccess(result) && result.success).toEqual({ access: 'local' });
  });

  it('accepts empty fields with the local access', () => {
    expect(Result.isSuccess(validateLocalSetting({ host: '', url: ' ', token: '' }))).toBe(true);
  });

  it('names a repository URL and a token sent with the local access', () => {
    expect(
      issuesOf(validateLocalSetting({ url: 'https://github.com/a/b.git', token: 'secret' })),
    ).toEqual(['url', 'token']);
  });
});

describe('LOCAL_AUTHOR', () => {
  it('is Pocket Comms on localhost', () => {
    expect(LOCAL_AUTHOR).toEqual({ name: 'Pocket Comms', email: 'pocket-comms@localhost' });
  });
});

describe('commitAuthor', () => {
  it('uses the name and the email the host gives', () => {
    expect(
      commitAuthor('gitlab', 'gitlab.com', {
        id: 7,
        login: 'nils',
        name: 'Nils',
        email: 'nils@example.com',
      }),
    ).toEqual({ name: 'Nils', email: 'nils@example.com' });
  });

  it('falls back to the login and the no-reply address of GitHub', () => {
    expect(
      commitAuthor('github', 'github.com', { id: 1234, login: 'smotastic', name: '', email: '' }),
    ).toEqual({ name: 'smotastic', email: '1234+smotastic@users.noreply.github.com' });
  });

  it('falls back to the no-reply address of a GitLab or Gitea server', () => {
    expect(commitAuthor('gitlab', 'gitlab.example.com', { id: 3, login: 'bot' }).email).toBe(
      'bot@noreply.gitlab.example.com',
    );
    expect(commitAuthor('gitea', 'localhost:3000', { id: 3, login: 'mission-bot' }).email).toBe(
      'mission-bot@noreply.localhost',
    );
  });
});

describe('gitUsername', () => {
  it('is the user name each host takes with a token', () => {
    expect(gitUsername('github', 'smotastic')).toBe('x-access-token');
    expect(gitUsername('gitlab', 'nils')).toBe('oauth2');
    expect(gitUsername('gitea', 'mission-bot')).toBe('mission-bot');
  });
});

describe('isSameRepository', () => {
  it('ignores a trailing .git or slash and the case of the server', () => {
    expect(isSameRepository('https://GitHub.com/a/b.git', 'https://github.com/a/b/')).toBe(true);
  });

  it('tells another repository apart', () => {
    expect(isSameRepository('https://github.com/a/b', 'https://github.com/a/c')).toBe(false);
  });
});
