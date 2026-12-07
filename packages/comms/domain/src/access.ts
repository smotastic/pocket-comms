/**
 * Whether a Tailscale login may use the app (spec 004, requirement 21). An allowed login that ends
 * in `@` names a user with any identity provider (`smotastic@` lets `smotastic@github` in); any
 * other allowed login must match exactly. A missing login, or an allowed login without a user
 * name, lets nobody in.
 */
export const isAllowedLogin = (login: string | undefined, allowed: string): boolean => {
  if (login === undefined || allowed === '' || allowed.startsWith('@')) return false;
  if (!allowed.endsWith('@')) return login === allowed;
  const provider = login.slice(allowed.length);
  return login.startsWith(allowed) && provider !== '' && !provider.includes('@');
};

/** How a request may use the app (ADR 0029). */
export type AccessDecision = 'tailscale' | 'cookie' | 'token' | 'refused';

/** What a request shows of who sends it; the cookie and the token are already checked. */
export interface AccessFacts {
  /** The `Tailscale-User-Login` header, which only `tailscale serve` sets. */
  readonly login: string | undefined;
  readonly host: string | undefined;
  /** A browser's `Origin` header, when it sent one. */
  readonly origin: string | undefined;
  /** The request came through a proxy (`X-Forwarded-For`, a Funnel request). */
  readonly proxied: boolean;
  readonly validCookie: boolean;
  readonly validToken: boolean;
}

export interface AccessRules {
  /** The Tailscale login that may use the app; none refuses every Tailscale request. */
  readonly allowedLogin: string | undefined;
  /** The port the server listens on. */
  readonly port: number;
}

/**
 * Whether a request may use the app: a Tailscale request only with the allowed login and the
 * machine's tailnet name as its host; a request
 * on the machine itself with the local access token, or with the login cookie from a page of the
 * app. The cookie and the token count only on the server's own host names, so a web page on
 * another name that resolves to this machine (DNS rebinding) is refused.
 */
export const decideAccess = (facts: AccessFacts, rules: AccessRules): AccessDecision => {
  if (facts.login !== undefined) {
    // `tailscale serve` keeps the machine's tailnet name as the host; a page on another name
    // (DNS rebinding) could set the header itself.
    const host = facts.host?.toLowerCase().replace(/:443$/u, '');
    const tailnetHost = host !== undefined && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/u.test(host);
    const ownOrigin =
      facts.origin === undefined || facts.origin.toLowerCase() === `https://${host}`;
    return tailnetHost &&
      ownOrigin &&
      rules.allowedLogin !== undefined &&
      isAllowedLogin(facts.login, rules.allowedLogin)
      ? 'tailscale'
      : 'refused';
  }
  const own = [`127.0.0.1:${rules.port}`, `localhost:${rules.port}`];
  if (facts.proxied) return 'refused';
  if (facts.host === undefined || !own.includes(facts.host.toLowerCase())) return 'refused';
  if (facts.validToken) return 'token';
  const ownOrigin =
    facts.origin === undefined || own.some((host) => facts.origin === `http://${host}`);
  return facts.validCookie && ownOrigin ? 'cookie' : 'refused';
};
