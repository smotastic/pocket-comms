import { validationMiddlewareLayer } from '@pocket-comms/backend-shared/http';
import { CommsApi } from '@pocket-comms/comms-contract';
import type * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { HttpApiBuilder, HttpApiScalar } from 'effect/http-api';
import { activityHandlers } from './activity.handlers.js';
import { agentsHandlers } from './agents.handlers.js';
import { autopilotHandlers } from './autopilot.handlers.js';
import { bodyLimit } from './body-limit.js';
import { brainstormHandlers } from './brainstorm.handlers.js';
import { currentWorkHandlers } from './current-work.handlers.js';
import { flightArchiveHandlers } from './flight-archive.handlers.js';
import { logbookHandlers } from './logbook.handlers.js';
import { issuesHandlers } from './issues.handlers.js';
import { missionsHandlers } from './missions.handlers.js';
import { planetsHandlers } from './planets.handlers.js';
import { tasksHandlers } from './tasks.handlers.js';
import { healthLayer } from './health.handlers.js';
import { buddyAccessLayer, homeHandlers } from './home.handlers.js';
import { imageSweepLayer, imagesHandlers } from './images.handlers.js';
import { accessGuard, loginRoute, ownerAccessLayer } from './access.js';
import { accessHandlers } from './access.handlers.js';
import { pullRequestsHandlers } from './pull-requests.handlers.js';
import { pushHandlers, pushWatchLayer } from './push.handlers.js';
import { quickRepliesHandlers } from './quick-replies.handlers.js';
import { modelsHandlers } from './models.handlers.js';
import { usageHandlers } from './usage.handlers.js';
import { settingsHandlers } from './settings.handlers.js';
import { speechHandlers } from './speech.handlers.js';
import { taskStartsHandlers } from './task-starts.handlers.js';
import { alertsHandlers, todosHandlers } from './todos.handlers.js';
import { memoryHandlers } from './memory.handlers.js';
import { mcpLayer } from './mcp.js';
import { webAppLayer } from './web-app.js';

export interface CommsServerOptions<E, R> {
  /** Succeeds while the server can serve, such as while Herdr answers. */
  readonly readiness: Effect.Effect<void, E, R>;
  /** The folder of the built web app; without it the server serves the API only. */
  readonly webDist?: string;
  /** The release's version, which `/health/live` reports; `dev` outside a release. */
  readonly version?: string;
}

/** The API routes with the handlers' middleware. The caller provides the inbound ports. */
export const commsApiLayer = () =>
  HttpApiBuilder.layer(CommsApi, { openapiPath: '/docs/openapi.json' }).pipe(
    Layer.provide([
      agentsHandlers,
      planetsHandlers,
      tasksHandlers,
      issuesHandlers,
      brainstormHandlers,
      imagesHandlers,
      activityHandlers,
      pushHandlers,
      quickRepliesHandlers,
      speechHandlers,
      pullRequestsHandlers,
      currentWorkHandlers,
      taskStartsHandlers,
      missionsHandlers,
      autopilotHandlers,
      flightArchiveHandlers,
      alertsHandlers,
      todosHandlers,
      memoryHandlers,
      logbookHandlers,
      modelsHandlers,
      usageHandlers,
      settingsHandlers,
      accessHandlers,
      homeHandlers,
    ]),
    Layer.provide(ownerAccessLayer),
    Layer.provide(buddyAccessLayer),
    Layer.provide(validationMiddlewareLayer),
  );

/**
 * Every route of the server behind the access guard (ADR 0029), and `/login`: the API, its document and browser UI at
 * `/docs`, the health routes and, when built, the web app; and the MCP server at `/mcp` behind its
 * tool token (spec 073).
 */
export const commsServerLayer = <E, R>({
  readiness,
  webDist,
  version = 'dev',
}: CommsServerOptions<E, R>) =>
  Layer.mergeAll(
    commsApiLayer(),
    loginRoute,
    HttpApiScalar.layer(CommsApi, { path: '/docs' }),
    healthLayer(readiness, version),
    imageSweepLayer,
    pushWatchLayer,
    webDist === undefined ? Layer.empty : webAppLayer(webDist),
    mcpLayer(version),
    accessGuard,
    bodyLimit,
  );
