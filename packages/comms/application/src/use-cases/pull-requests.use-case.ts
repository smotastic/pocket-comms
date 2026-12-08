import {
  attachTo,
  MAX_DIFF_BYTES,
  parseRepositoryName,
  parseUnifiedDiff,
  samePullRequest,
  type AttachedPullRequestRef,
  type PullRequestName,
  type PullRequestRef,
} from '@pocket-comms/comms-domain';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Semaphore from 'effect/Semaphore';
import type {
  AttachedPullRequestDto,
  AttachPullRequestInput,
  PullRequestChangesDto,
} from '../dto/pull-request.dto.js';
import {
  InvalidPullRequestError,
  NoConversationError,
  PullRequestNotFoundError,
} from '../errors.js';
import { ForgeOutbound, type PullRequestInfo } from '../ports/forge.outbound.port.js';
import { PullRequestsOutbound } from '../ports/pull-requests.outbound.port.js';
import { makeLoadAgents } from './agents.js';

// The pull requests an agent attaches to its conversation (spec 031). The list is kept by the
// session id of the agent's conversation; title and state are read from Gitea each time, so they
// are never stale.

const OTHER_HOST = "Only pull requests on a planet's forge can be attached.";
const NOT_A_PULL_REQUEST =
  'This is not the address of a pull request, such as <forge>/<owner>/<repo>/pulls/<number> on Gitea, …/pull/<number> on GitHub or …/-/merge_requests/<number> on GitLab.';

/** How many pull requests of one list are read from their forge at once. */
const READ_CONCURRENCY = 4;

const plain = ({ forge, host, owner, name, number }: PullRequestRef): PullRequestRef => ({
  forge,
  host,
  owner,
  name,
  number,
});

const viewOf = (
  attached: AttachedPullRequestRef,
  info: PullRequestInfo,
): AttachedPullRequestDto => ({
  ...plain(attached),
  url: info.url,
  title: info.title,
  state: info.state,
});

export const makePullRequests = Effect.gen(function* () {
  const { find } = yield* makeLoadAgents;
  const forgeOutbound = yield* ForgeOutbound;
  const store = yield* PullRequestsOutbound;
  // One change of the file at a time, so two attaches never lose one another.
  const writing = yield* Semaphore.make(1);

  /** The session of the agent's conversation, if it has one. */
  const sessionOf = Effect.fn('PullRequests.sessionOf')(function* (ref: string) {
    const { agent } = yield* find(ref);
    return Option.fromNullishOr(agent.session);
  });

  const listOf = (session: string) =>
    store.load.pipe(Effect.map((lists) => ({ lists, list: lists[session] ?? [] })));

  // A change starts from the saved lists, or from none when the file is broken: a read never
  // replaces a broken file, only the next attach or removal writes over it (requirement 6).
  const listToChange = (session: string) =>
    listOf(session).pipe(
      Effect.catchTag('PullRequestsStoreError', (error) =>
        Effect.logWarning(`Writing over the attached pull requests: ${error.reason}`).pipe(
          Effect.as({ lists: {}, list: [] }),
        ),
      ),
    );

  const refOf = Effect.fn('PullRequests.refOf')(function* (input: AttachPullRequestInput) {
    if ('url' in input) {
      const address = yield* forgeOutbound.pullRequestOf(input.url.trim());
      if (address._tag === 'OtherHost') {
        return yield* new InvalidPullRequestError({ reason: OTHER_HOST });
      }
      if (address._tag === 'NotAPullRequest') {
        return yield* new InvalidPullRequestError({ reason: NOT_A_PULL_REQUEST });
      }
      return address.ref;
    }
    const repository = yield* Effect.fromResult(parseRepositoryName(input.repository.trim()));
    // Named without a page, its forge is found from the planets' repositories (spec 067).
    const ref: PullRequestRef = { forge: 'gitea', host: '', ...repository, number: input.number };
    return ref;
  });

  const attach = Effect.fn('PullRequests.attach')(function* (
    ref: string,
    input: AttachPullRequestInput,
  ) {
    const session = yield* sessionOf(ref);
    if (Option.isNone(session)) return yield* new NoConversationError({ ref });
    const pullRequest = yield* refOf(input);
    const info = yield* forgeOutbound.pullRequest(pullRequest);
    const now = yield* Clock.currentTimeMillis;
    const entry: AttachedPullRequestRef = { ...plain(pullRequest), url: info.url, attachedAt: now };
    yield* writing.withPermits(1)(
      Effect.gen(function* () {
        const { lists, list } = yield* listToChange(session.value);
        const next = yield* Effect.fromResult(attachTo(list, entry));
        if (next !== list) yield* store.save({ ...lists, [session.value]: next });
      }),
    );
    return viewOf(entry, info);
  });

  const unavailable = (attached: AttachedPullRequestRef) => (reason: string) =>
    Effect.succeed<AttachedPullRequestDto>({
      ...plain(attached),
      url: attached.url,
      unavailable: reason,
    });

  const list = Effect.fn('PullRequests.list')(function* (ref: string) {
    const session = yield* sessionOf(ref);
    if (Option.isNone(session)) return [];
    const { list: attached } = yield* listOf(session.value);
    return yield* Effect.forEach(
      attached,
      (entry) =>
        forgeOutbound.pullRequest(entry).pipe(
          Effect.map((info) => viewOf(entry, info)),
          Effect.catchTags({
            PullRequestNotFoundError: () =>
              unavailable(entry)(
                "The forge has no such pull request now, or its CLI's login cannot read it.",
              ),
            ForgeNotReachableError: (error) =>
              unavailable(entry)(error.reason ?? 'The forge cannot be reached.'),
            ForgeUnavailableError: (error) => unavailable(entry)(error.reason),
          }),
        ),
      { concurrency: READ_CONCURRENCY },
    );
  });

  const remove = Effect.fn('PullRequests.remove')(function* (
    ref: string,
    pullRequest: PullRequestName,
  ) {
    const session = yield* sessionOf(ref);
    if (Option.isNone(session)) return;
    yield* writing.withPermits(1)(
      Effect.gen(function* () {
        const { lists, list: attached } = yield* listToChange(session.value);
        const next = attached.filter((entry) => !samePullRequest(entry, pullRequest));
        if (next.length !== attached.length) {
          yield* store.save({ ...lists, [session.value]: next });
        }
      }),
    );
  });

  const changes = Effect.fn('PullRequests.changes')(function* (
    ref: string,
    pullRequest: PullRequestName,
  ) {
    const session = yield* sessionOf(ref);
    const attached = Option.isNone(session)
      ? undefined
      : (yield* listOf(session.value)).list.find((entry) => samePullRequest(entry, pullRequest));
    if (attached === undefined) {
      const { owner, name, number } = pullRequest;
      return yield* new PullRequestNotFoundError({ owner, name, number });
    }
    const info = yield* forgeOutbound.pullRequest(attached);
    const diff = yield* forgeOutbound.pullRequestDiff(attached, MAX_DIFF_BYTES);
    if (Option.isSome(diff)) {
      return {
        pullRequest: viewOf(attached, info),
        tooLarge: false,
        files: parseUnifiedDiff(diff.value),
      } satisfies PullRequestChangesDto;
    }
    const files = yield* forgeOutbound.pullRequestFiles(attached);
    return {
      pullRequest: viewOf(attached, info),
      tooLarge: true,
      files,
    } satisfies PullRequestChangesDto;
  });

  return { attach, list, remove, changes };
});
