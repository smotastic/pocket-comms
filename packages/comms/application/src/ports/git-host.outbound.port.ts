import type { GitHost, GitHostUser, RepositoryAddress } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import type * as Redacted from 'effect/Redacted';
import type { GitHostRefusedError } from '../errors.js';

// The git hosts of the memory core (spec 056): one adapter per host behind one port, picked by
// the host. Each reads, through its host's API, who a token belongs to and whether it may push.

export class GitHostOutbound extends Context.Service<
  GitHostOutbound,
  {
    /**
     * The user `token` belongs to, when it may push to the repository at `address`. A refused
     * token, a missing repository or a missing right fails with a reason for the owner, which
     * never holds the token.
     */
    readonly identify: (
      host: GitHost,
      address: RepositoryAddress,
      token: Redacted.Redacted<string>,
    ) => Effect.Effect<GitHostUser, GitHostRefusedError>;
  }
>()('comms/application/GitHostOutbound') {}
