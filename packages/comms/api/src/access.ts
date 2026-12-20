import { AccessInbound, type AccessRequest } from '@pocket-comms/comms-application';
import { OwnerAccess } from '@pocket-comms/comms-contract';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http';
import { MCP_PATH } from './mcp.js';
import { forbidden } from './problems.js';

// The owner's access on every route (ADR 0029): the allowed Tailscale login, a login cookie or the
// local access token. `/login` turns a login link into a cookie and is its own check, and `/mcp`
// checks its tool token (spec 073, ADR 0034).

// `tailscale serve` adds the caller's login as this header and drops one the caller sent.
const LOGIN_HEADER = 'tailscale-user-login';
export const SESSION_COOKIE = 'comms_session';
const SESSION_SECONDS = 30 * 24 * 60 * 60;

const requestOf = (request: HttpServerRequest.HttpServerRequest): AccessRequest => {
  const bearer = /^Bearer\s+(\S+)$/u.exec(request.headers['authorization'] ?? '')?.[1];
  return {
    login: request.headers[LOGIN_HEADER],
    host: request.headers['host'],
    origin: request.headers['origin'],
    // `tailscale serve` adds these; a request from the machine itself has none.
    proxied:
      request.headers['x-forwarded-for'] !== undefined ||
      request.headers['tailscale-funnel-request'] !== undefined,
    cookie: request.cookies[SESSION_COOKIE],
    bearer,
  };
};

const forbiddenResponse = () =>
  HttpServerResponse.jsonUnsafe(
    { type: forbidden.type, title: forbidden.title, status: 403, detail: forbidden.detail },
    { status: 403, contentType: 'application/problem+json' },
  );

const LOGIN_REFUSED = `<!doctype html><meta charset="utf-8"><title>Pocket Comms</title>
<p>This login link is used, expired or unknown. Run <code>pocket-comms open</code> on this machine for a new one.</p>`;

/**
 * The check on every route but `/login` and `/mcp`: a request without access gets a `403` problem.
 */
export const accessGuard = Layer.unwrap(
  AccessInbound.use((access) =>
    Effect.succeed(
      HttpRouter.middleware(
        (httpEffect) =>
          Effect.gen(function* () {
            const request = yield* HttpServerRequest.HttpServerRequest;
            const path = new URL(request.url, 'http://x').pathname;
            if (request.method === 'GET' && path === '/login') return yield* httpEffect;
            // The MCP server checks its own tool token (spec 073); the owner's access opens nothing there.
            if (path === MCP_PATH) return yield* httpEffect;
            const decision = yield* access.decide(requestOf(request));
            return decision === 'refused' ? forbiddenResponse() : yield* httpEffect;
          }),
        { global: true },
      ),
    ),
  ),
);

/** The contract's `OwnerAccess`, with the same check as the guard. */
export const ownerAccessLayer = Layer.effect(
  OwnerAccess,
  Effect.gen(function* () {
    const access = yield* AccessInbound;
    return (httpEffect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        if ((yield* access.decide(requestOf(request))) === 'refused') {
          return yield* Effect.fail(forbidden);
        }
        return yield* httpEffect;
      });
  }),
);

/** `/login?token=…`: a valid login link sets the login cookie and opens the app. */
export const loginRoute = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const access = yield* AccessInbound;
    yield* router.add(
      'GET',
      '/login',
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const token = new URL(request.url, 'http://x').searchParams.get('token') ?? '';
        const { cookie: _cookie, bearer: _bearer, ...facts } = requestOf(request);
        const cookie = token === '' ? Option.none() : yield* access.login(token, facts);
        if (Option.isNone(cookie)) {
          return HttpServerResponse.text(LOGIN_REFUSED, {
            status: 403,
            contentType: 'text/html; charset=utf-8',
          });
        }
        return yield* HttpServerResponse.empty({ status: 303, headers: { location: '/' } }).pipe(
          HttpServerResponse.setCookie(SESSION_COOKIE, cookie.value, {
            httpOnly: true,
            sameSite: 'strict',
            path: '/',
            maxAge: `${SESSION_SECONDS} seconds`,
          }),
          Effect.orDie,
        );
      }),
    );
  }),
);
