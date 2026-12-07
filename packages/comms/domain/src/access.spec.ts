import { describe, expect, it } from '@effect/vitest';
import { decideAccess, isAllowedLogin } from './access.js';

describe('isAllowedLogin', () => {
  it.each(['smotastic@github', 'smotastic@passkey'])(
    'lets %s in when the allowed login names the user with any provider',
    (login) => {
      expect(isAllowedLogin(login, 'smotastic@')).toBe(true);
    },
  );

  it.each([
    ['someone@github', 'smotastic@'],
    ['smotastic@github.evil@x', 'smotastic@github'],
    ['smotastic', 'smotastic@'],
    ['', 'smotastic@'],
    ['smotastic@github', 'smotastic@gitlab'],
  ])('keeps %s out when the allowed login is %s', (login, allowed) => {
    expect(isAllowedLogin(login, allowed)).toBe(false);
  });

  it('matches a complete login exactly', () => {
    expect(isAllowedLogin('smotastic@github', 'smotastic@github')).toBe(true);
  });

  it('keeps a request without a login out', () => {
    expect(isAllowedLogin(undefined, 'smotastic@')).toBe(false);
  });

  it('lets nobody in when the allowed login is empty or only a provider', () => {
    expect(isAllowedLogin('@github', '@')).toBe(false);
    expect(isAllowedLogin('anyone@github', '')).toBe(false);
  });
});

describe('decideAccess', () => {
  const rules = { allowedLogin: 'smotastic@' as string | undefined, port: 4410 };
  const local = {
    login: undefined,
    host: '127.0.0.1:4410',
    origin: undefined,
    proxied: false,
    validCookie: false,
    validToken: false,
  };
  const tailnet = { ...local, host: 'mini.tail5e6d.ts.net' };

  it('lets the allowed Tailscale login in, and no other', () => {
    expect(
      decideAccess({ ...local, host: 'mini.tail.ts.net', login: 'smotastic@github' }, rules),
    ).toBe('tailscale');
    expect(decideAccess({ ...local, host: 'mini.tail.ts.net', login: 'other@github' }, rules)).toBe(
      'refused',
    );
  });

  it('refuses every Tailscale login without an allowed login', () => {
    expect(
      decideAccess(
        { ...tailnet, login: 'smotastic@github' },
        { ...rules, allowedLogin: undefined },
      ),
    ).toBe('refused');
  });

  it('takes the Tailscale header only on the tailnet name, from a page of that name', () => {
    const login = 'smotastic@github';
    expect(decideAccess({ ...tailnet, login, host: 'mini.tail5e6d.ts.net:443' }, rules)).toBe(
      'tailscale',
    );
    expect(decideAccess({ ...tailnet, login, origin: 'https://mini.tail5e6d.ts.net' }, rules)).toBe(
      'tailscale',
    );
    // A page that rebinds its own name to this machine and sets the header itself.
    expect(decideAccess({ ...local, login, host: 'evil.test:4410' }, rules)).toBe('refused');
    expect(decideAccess({ ...local, login }, rules)).toBe('refused');
    expect(decideAccess({ ...tailnet, login, origin: 'https://evil.test' }, rules)).toBe('refused');
  });

  it('never takes a cookie or a token on a request through Tailscale', () => {
    expect(
      decideAccess({ ...local, login: 'other@github', validCookie: true, validToken: true }, rules),
    ).toBe('refused');
  });

  it('never takes a cookie or a token on a request that came through a proxy', () => {
    expect(decideAccess({ ...local, proxied: true, validToken: true }, rules)).toBe('refused');
    expect(decideAccess({ ...local, proxied: true, validCookie: true }, rules)).toBe('refused');
  });

  it('takes the local access token and the login cookie on the machine itself', () => {
    expect(decideAccess({ ...local, validToken: true }, rules)).toBe('token');
    expect(decideAccess({ ...local, host: 'localhost:4410', validCookie: true }, rules)).toBe(
      'cookie',
    );
    expect(
      decideAccess({ ...local, validCookie: true, origin: 'http://127.0.0.1:4410' }, rules),
    ).toBe('cookie');
  });

  it('refuses a cookie from a page on another origin, and any other host name', () => {
    expect(decideAccess({ ...local, validCookie: true, origin: 'http://evil.test' }, rules)).toBe(
      'refused',
    );
    expect(decideAccess({ ...local, host: 'evil.test:4410', validCookie: true }, rules)).toBe(
      'refused',
    );
    expect(decideAccess({ ...local, host: '127.0.0.1:9999', validToken: true }, rules)).toBe(
      'refused',
    );
    expect(decideAccess({ ...local, host: undefined, validToken: true }, rules)).toBe('refused');
  });

  it('refuses a local request with neither', () => {
    expect(decideAccess(local, rules)).toBe('refused');
  });
});
