import { AgentToolsInbound } from '@pocket-comms/comms-application';
import { mcpServerLayer } from '@smotastic/pocket-agent/mcp';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { HttpRouter } from 'effect/http';

// The MCP server of Pocket Comms at `/mcp` (spec 073, ADR 0034): the tools an outside agent's
// server, such as pocket-bridge, may use. Only a tool token lets a request in; the access guard of
// ADR 0029 leaves `/mcp` to this check.

/** The path of the MCP server; the access guard passes it to the tool token check. */
export const MCP_PATH = '/mcp';

/** Serves the agent tools behind the tool token check. */
export const mcpLayer = (
  version: string,
): Layer.Layer<never, never, HttpRouter.HttpRouter | AgentToolsInbound> =>
  Layer.unwrap(
    Effect.map(AgentToolsInbound, (agentTools) =>
      mcpServerLayer({
        name: 'pocket-comms',
        version,
        path: MCP_PATH,
        authorize: agentTools.authorize,
        tools: Effect.succeed(agentTools.tools),
      }),
    ),
  );
