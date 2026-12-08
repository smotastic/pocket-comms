import { MissionBotError } from '@pocket-comms/comms-application';
import type { ForgeRepository } from '@pocket-comms/comms-domain';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import type { ApiConnection, ApiMethod } from '../forge/api.js';

// What the mission bot needs of one forge (spec 067): its user, its rights on a repository, the
// labels, comments and issues it writes, its release tags, and where a mission's worktree pushes.
// Each forge has its own backend; the lanes, labels and worktree setup on top are the same.

/** The bot's user on a forge: its login and the email of its commits. */
export interface BotUser {
  readonly login: string;
  /** Its email, or the forge's no-reply address for it. */
  readonly email: string;
}

export interface LabelStyle {
  readonly color: string;
  readonly description: string;
}

export interface BotBackend {
  /** The forge's name for messages, such as `GitHub`. */
  readonly forgeName: string;
  readonly user: Effect.Effect<BotUser, MissionBotError>;
  /** Whether the bot may push and write issues; a repository it cannot see may do neither. */
  readonly access: (
    repository: ForgeRepository,
  ) => Effect.Effect<
    { readonly canPush: boolean; readonly canWriteIssues: boolean },
    MissionBotError
  >;
  /** The names of the repository's labels. */
  readonly labels: (
    repository: ForgeRepository,
  ) => Effect.Effect<ReadonlyArray<string>, MissionBotError>;
  readonly createLabel: (
    repository: ForgeRepository,
    name: string,
    style: LabelStyle,
  ) => Effect.Effect<void, MissionBotError>;
  readonly addLabel: (
    repository: ForgeRepository,
    number: number,
    name: string,
  ) => Effect.Effect<void, MissionBotError>;
  readonly removeLabel: (
    repository: ForgeRepository,
    number: number,
    name: string,
  ) => Effect.Effect<void, MissionBotError>;
  readonly comment: (
    repository: ForgeRepository,
    number: number,
    body: string,
  ) => Effect.Effect<void, MissionBotError>;
  readonly openIssue: (
    repository: ForgeRepository,
    issue: { readonly title: string; readonly body: string },
  ) => Effect.Effect<number, MissionBotError>;
  /** Closes the issue; the comment before it is the caller's. */
  readonly closeIssue: (
    repository: ForgeRepository,
    number: number,
  ) => Effect.Effect<void, MissionBotError>;
  /** Tags `target` as `tag`; an existing tag on the same commit is fine. */
  readonly pushTag: (
    repository: ForgeRepository,
    tag: string,
    target: string,
  ) => Effect.Effect<void, MissionBotError>;
  /** The HTTP clone URL a mission's worktree pushes to. */
  readonly pushUrl: (repository: ForgeRepository) => string;
}

export const botError = (reason: string) => new MissionBotError({ reason });

/** A repository path segment by segment, so a GitLab group path keeps its slashes. */
export const pathOf = ({ owner, name }: { readonly owner: string; readonly name: string }) =>
  [...owner.split('/'), name].map(encodeURIComponent).join('/');

/** One request through a CLI's API as the bot, with any status; a failure to ask is the error. */
export const rawThrough =
  (api: ApiConnection, forgeName: string, deadline: Duration.Input) =>
  (method: ApiMethod, path: string, body?: unknown) =>
    Effect.gen(function* () {
      const answer = yield* api
        .request(method, path, { deadline, ...(body === undefined ? {} : { body }) })
        .pipe(
          Effect.mapError((error) => botError(error.reason ?? `${forgeName} cannot be reached.`)),
        );
      if ('tooLarge' in answer) return yield* botError(`${forgeName} answered too much.`);
      return answer;
    });

/**
 * One request as the bot: a `404` is `undefined`, a refused token and any other failure are the
 * bot's error with the forge's name.
 */
export const sendThrough = (api: ApiConnection, forgeName: string, deadline: Duration.Input) => {
  const raw = rawThrough(api, forgeName, deadline);
  return (method: ApiMethod, path: string, body?: unknown) =>
    Effect.gen(function* () {
      const answer = yield* raw(method, path, body);
      if (answer.status === 404) return undefined;
      if (answer.status === 401 || answer.status === 403) {
        return yield* botError(`${forgeName} refused the mission bot's token (${answer.status}).`);
      }
      if (answer.status >= 400) return yield* botError(`${forgeName} answered ${answer.status}.`);
      return answer;
    });
};

/** The JSON of an answer's body; an unknown shape is the bot's error. */
export const jsonOf = (body: Buffer, forgeName: string) =>
  Effect.try({
    try: (): unknown => (body.length === 0 ? null : JSON.parse(body.toString('utf-8'))),
    catch: () => botError(`${forgeName} answered in an unknown shape.`),
  });
