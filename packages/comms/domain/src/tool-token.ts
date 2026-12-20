import * as Result from 'effect/Result';
import { InvalidInputError } from './errors.js';

// The rules of tool tokens: the names of the secrets an outside agent's server, such as
// pocket-bridge, sends as bearer to the MCP server of Pocket Comms at /mcp.

/** The secret name a tool token is sealed under, such as `toolToken@pocket-bridge`. */
export const TOOL_TOKEN_PREFIX = 'toolToken@';

const NAME = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/u;

/** Checks the name the owner gives a tool token, such as `pocket-bridge`. */
export const validateToolTokenName = (raw: string): Result.Result<string, InvalidInputError> => {
  const name = raw.trim();
  return NAME.test(name)
    ? Result.succeed(name)
    : Result.fail(
        new InvalidInputError({
          issues: [
            {
              field: 'name',
              message: 'Give 1 to 40 lowercase letters, digits or dashes, such as pocket-bridge.',
            },
          ],
        }),
      );
};

/** The tool token's name a sealed secret name keeps; none for another secret. */
export const toolTokenNameOf = (secretName: string): string | undefined => {
  if (!secretName.startsWith(TOOL_TOKEN_PREFIX)) return undefined;
  const name = secretName.slice(TOOL_TOKEN_PREFIX.length);
  return NAME.test(name) ? name : undefined;
};
