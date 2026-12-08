import {
  cutIssueBody,
  cutList,
  cutMatches,
  excerptLines,
  isBinary,
  isDeniedPath,
  MAX_CODE_FILE_BYTES,
  MAX_LISTED_FILES,
  orderIssues,
  parseCodePath,
  parseProposedIssue,
  parseIssueEdit,
  parseSearchPattern,
  shortCommit,
  type CodeRevision,
  type InvalidInputError,
  type Repository,
  type ProposedIssue,
  type IssueRead,
  type IssueText,
  type LaneSuggestion,
} from '@pocket-comms/comms-domain';
import { defineTool, ToolRefusal, type AgentTool } from '@smotastic/pocket-agent';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import type { RepositoryGitError } from '../errors.js';
import { ForgeOutbound } from '../ports/forge.outbound.port.js';
import { MemoryInbound } from '../ports/memory.inbound.port.js';
import { RepositoriesOutbound } from '../ports/repositories.outbound.port.js';
import { makeIssuePlanet } from '../use-cases/issue-planet.js';
import { makePlanetRegistry } from '../use-cases/planet-registry.js';

// The tools of the brainstorm. Six read: the planets, their issues, and a planet's committed code
// (spec 054), where a path is checked by the domain and a planet is only ever a name the registry
// lists. Two propose, a new issue or an edit of one, with the brainstorm images that go along, and
// end the turn: only the owner's decision writes an issue. Four more keep notes in the memory core
// (spec 055) and write at once, because the owner is in the conversation.

const PlanetName = Schema.String.annotate({
  description: 'The name of a planet, as list_planets names it.',
});

const Folder = Schema.optional(
  Schema.String.annotate({
    description: 'A folder of the planet, relative to its root, such as `src/sound`; none for all.',
  }),
);

const LineNumber = Schema.Int.check(Schema.isGreaterThan(0));

const IssueNumber = Schema.Int.check(Schema.isGreaterThan(0)).annotate({
  description: "The issue's number in the planet's forge repository.",
});

const Images = Schema.optional(
  Schema.Array(Schema.Int).annotate({
    description:
      'The numbers of the brainstorm images that belong to the issue, at most five. The owner may change the choice.',
  }),
);

const refuse = (message: string) => Effect.fail(new ToolRefusal({ message }));

const refusal = (error: InvalidInputError) =>
  refuse(error.issues.map((issue) => issue.message).join(' '));

/** An edit Pi proposes, with the issue as Pi last read it. */
export interface ProposedEdit extends IssueText {
  readonly read: IssueRead;
  /** The lane Pi suggests, with its reason (spec 035). */
  readonly suggestedLane?: LaneSuggestion | undefined;
  /** The brainstorm images that go along, by image id. */
  readonly images: ReadonlyArray<string>;
}

/**
 * The lane Pi suggests for a proposal (spec 035): none for an issue that is only filed, hop for a
 * small fix, refactor or docs change, full flight for a feature that needs a grilling.
 */
const LaneParameters = {
  lane: Schema.optional(
    Schema.Literals(['none', 'hop', 'full-flight']).annotate({
      description:
        'The lane you suggest: none to only file it, hop for a small fix, refactor or docs change that needs no grilling, full-flight for a feature or behaviour that needs a grilling first. The owner may change it.',
    }),
  ),
  laneReason: Schema.optional(Schema.String.annotate({ description: 'One line: why this lane.' })),
};

const suggestionOf = (
  lane: LaneSuggestion['lane'] | undefined,
  reason: string | undefined,
): LaneSuggestion | undefined =>
  lane === undefined ? undefined : { lane, reason: (reason ?? '').trim().slice(0, 300) };

/** What the tools of one turn do in the brainstorm they run for. */
export interface BrainstormHooks {
  /** Shows a new issue proposal, with these brainstorm images by id, and answers its id. */
  readonly propose: (
    issue: ProposedIssue,
    images: ReadonlyArray<string>,
    suggestedLane?: LaneSuggestion,
  ) => Effect.Effect<string>;
  /** Shows an edit proposal to the owner and answers its id. */
  readonly proposeEdit: (edit: ProposedEdit) => Effect.Effect<string>;
  /** Keeps this read as the last read of its issue. */
  readonly remember: (read: IssueRead) => Effect.Effect<void>;
  /** The last read of a planet's issue in this brainstorm, if Pi read it. */
  readonly readOf: (planet: string, number: number) => Effect.Effect<IssueRead | undefined>;
  /** The ids of the brainstorm images with these numbers; a number of no image is refused. */
  readonly images: (
    numbers: ReadonlyArray<number>,
  ) => Effect.Effect<Result.Result<ReadonlyArray<string>, InvalidInputError>>;
}

const NoteId = Schema.String.annotate({
  description:
    "The note's id: a readable slug of letters, digits, ., _ or -, such as docker-build-cache.",
});

/** The tools that keep notes (spec 055); their rows show the note's id. */
const NOTE_TOOLS = new Set(['read_note', 'write_note', 'delete_note']);

/** A target shows at most this many characters; Pi chooses the planet names it passes. */
const MAX_TARGET = 80;

/** The parts of a call's input a row may show; anything else in it is ignored. */
const Shown = Schema.Struct({
  planet: Schema.optional(Schema.String),
  number: Schema.optional(Schema.Number),
  path: Schema.optional(Schema.String),
  folder: Schema.optional(Schema.String),
  id: Schema.optional(Schema.String),
});

const decodeShown = Schema.decodeUnknownOption(Shown);

/**
 * What a tool's row in the brainstorm shows of its call (spec 026): the planet, the issue, the file
 * or the folder it works on (spec 054), never the rest of its input, such as a proposed body or a
 * search pattern.
 */
export const describeBrainstormCall = (
  tool: string,
  input: Schema.Json,
): { readonly target?: string } => {
  const shown = decodeShown(input);
  if (Option.isNone(shown)) return {};
  const target = targetOf(tool, shown.value);
  if (target === undefined) return {};
  return { target: target.length <= MAX_TARGET ? target : `${target.slice(0, MAX_TARGET - 1)}…` };
};

const targetOf = (
  tool: string,
  { planet, number, path, folder, id }: typeof Shown.Type,
): string | undefined => {
  if (NOTE_TOOLS.has(tool) && id !== undefined && id !== '') return `note ${id}`;
  if (planet === undefined || planet === '') return undefined;
  if (number !== undefined) return `${planet} #${number}`;
  const place = path ?? folder?.replace(/\/+$/u, '');
  return place !== undefined && place !== '' ? `${planet}/${place}` : planet;
};

export const makeBrainstormTools = Effect.gen(function* () {
  const planetsOutbound = yield* RepositoriesOutbound;
  const forgeOutbound = yield* ForgeOutbound;
  const issuePlanet = yield* makeIssuePlanet;
  const registry = yield* makePlanetRegistry;
  const memory = yield* MemoryInbound;

  const readRefusals = {
    MemoryCoreNotConfiguredError: () =>
      refuse('The instance has no memory core, so there are no notes.'),
    MemoryCoreError: (error: { readonly reason: string }) =>
      refuse(`The memory core cannot be read or written: ${error.reason}`),
  };
  const writeRefusals = {
    ...readRefusals,
    InvalidInputError: (error: InvalidInputError) => refusal(error),
  };

  /** A write that was committed but not pushed is saved: it goes out with the next write. */
  const notPushed = (done: string) => () =>
    Effect.succeed(`${done} It goes out with the next change of the memory core.`);

  const findPlanet = (name: string) =>
    issuePlanet(name).pipe(
      Effect.catchTag('PlanetNotFoundError', () =>
        refuse(`There is no planet ${name}. Call list_planets for their names.`),
      ),
    );

  const repositoryOf = (planet: string) =>
    Effect.gen(function* () {
      const { repository, noForge } = yield* findPlanet(planet);
      if (Option.isNone(repository)) {
        return yield* refuse(
          `${planet} has no forge Pocket Comms can reach. ${noForge ?? ''}`.trim(),
        );
      }
      return repository.value;
    });

  const forgeRefusals = {
    ForgeNotReachableError: (error: { readonly reason?: string | undefined }) =>
      refuse(error.reason ?? "The planet's forge cannot be used."),
    ForgeUnavailableError: (error: { readonly reason: string }) =>
      refuse(`The forge cannot be reached: ${error.reason}`),
  };

  const gitRefusal = (planet: string) => (error: RepositoryGitError) =>
    refuse(`The code of ${planet} cannot be read: ${error.reason}`);

  /** What every code output starts with: the ref, the short commit and the reasons to doubt it. */
  const revisionFields = (revision: CodeRevision, notes: ReadonlyArray<string> = []) => {
    const all = [...(revision.note === undefined ? [] : [revision.note]), ...notes];
    return {
      ref: revision.ref,
      commit: shortCommit(revision.commit),
      ...(all.length > 0 ? { notes: all } : {}),
    };
  };

  const parsed = <A>(result: Result.Result<A, InvalidInputError>) =>
    Result.isFailure(result) ? refusal(result.failure) : Effect.succeed(result.success);

  /** The tools of one turn, which act on the brainstorm through `hooks`. */
  return (hooks: BrainstormHooks): ReadonlyArray<AgentTool> => {
    // Each planet is fetched at most once per turn, also when calls run side by side (spec 054).
    const revisions = new Map<string, Effect.Effect<CodeRevision, RepositoryGitError>>();
    const revisionOf = (planet: Repository) =>
      Effect.cached(planetsOutbound.codeRevision(planet, true)).pipe(
        Effect.map((fresh) => {
          const known = revisions.get(planet.name);
          if (known !== undefined) return known;
          revisions.set(planet.name, fresh);
          return fresh;
        }),
        Effect.flatten,
      );

    /** The planet and the commit its code is read at in this turn. */
    const codeOf = (name: string) =>
      Effect.gen(function* () {
        const { planet } = yield* findPlanet(name);
        const revision = yield* revisionOf(planet).pipe(Effect.catch(gitRefusal(name)));
        return { planet, revision };
      });

    return [
      defineTool({
        name: 'list_planets',
        description:
          "The owner's planets: the git repositories they registered, by name, and whether each has a repository on a forge Pocket Comms reaches, where issues can be filed.",
        parameters: Schema.Struct({}),
        run: () =>
          Effect.gen(function* () {
            const planets = yield* registry.planets;
            const listed = yield* Effect.forEach(planets, (planet) =>
              findPlanet(planet.name).pipe(
                Effect.map(({ repository }) => ({
                  name: planet.name,
                  onForge: Option.isSome(repository),
                })),
              ),
            );
            return { output: listed };
          }),
      }),
      defineTool({
        name: 'list_open_issues',
        description:
          "A planet's open issues on its forge, by number and title. Read them before proposing an issue, so no idea is filed twice.",
        parameters: Schema.Struct({ planet: PlanetName }),
        run: ({ planet }) =>
          Effect.gen(function* () {
            const repository = yield* repositoryOf(planet);
            const issues = yield* forgeOutbound
              .openIssues(repository)
              .pipe(Effect.catchTags(forgeRefusals));
            return {
              output: orderIssues(issues).map((issue) => ({
                number: issue.number,
                title: issue.title,
              })),
            };
          }),
      }),
      defineTool({
        name: 'list_planet_files',
        description: `The committed files of a planet's default branch below a folder, at most ${MAX_LISTED_FILES}, with the ref and commit they come from. Files that may hold secrets are left out.`,
        parameters: Schema.Struct({ planet: PlanetName, folder: Folder }),
        run: ({ planet, folder = '' }) =>
          Effect.gen(function* () {
            const below = yield* parsed(parseCodePath(folder, 'folder'));
            const { planet: found, revision } = yield* codeOf(planet);
            const files = yield* planetsOutbound
              .listCodeFiles(found, revision.commit, below)
              .pipe(Effect.catch(gitRefusal(planet)));
            const shown = cutList(
              files.map((file) => file.path).filter((path) => !isDeniedPath(path)),
              MAX_LISTED_FILES,
            );
            const notes = shown.cut
              ? [
                  `Showing ${shown.items.length} of ${shown.total} files; name a folder to see the rest.`,
                ]
              : shown.total === 0
                ? [`No file is listed below ${below === '' ? 'the root' : below}.`]
                : [];
            return { output: { ...revisionFields(revision, notes), files: shown.items } };
          }),
      }),
      defineTool({
        name: 'search_planet_code',
        description:
          "Searches the committed text files of a planet's default branch for an extended regular expression, as git grep -E does: at most 50 matching lines with their path and line number. Files that may hold secrets are left out.",
        parameters: Schema.Struct({
          planet: PlanetName,
          pattern: Schema.String.annotate({
            description: 'An extended regular expression, at most 200 characters.',
          }),
          folder: Folder,
          ignoreCase: Schema.optional(
            Schema.Boolean.annotate({ description: 'Whether case is ignored; false when absent.' }),
          ),
        }),
        run: ({ planet, pattern, folder = '', ignoreCase = false }) =>
          Effect.gen(function* () {
            const expression = yield* parsed(parseSearchPattern(pattern));
            const below = yield* parsed(parseCodePath(folder, 'folder'));
            const { planet: found, revision } = yield* codeOf(planet);
            const searched = yield* planetsOutbound
              .searchCode(found, revision.commit, {
                pattern: expression,
                folder: below,
                ignoreCase,
              })
              .pipe(Effect.catch(gitRefusal(planet)));
            const shown = cutMatches(
              searched.matches.filter((match) => !isDeniedPath(match.path)),
              searched.cut,
            );
            const notes = shown.cut
              ? ['There are more matches; narrow the pattern or the folder.']
              : shown.matches.length === 0
                ? ['Nothing matches.']
                : [];
            return {
              output: {
                ...revisionFields(revision, notes),
                matches: shown.matches.map(({ path, line, text }) => ({ path, line, text })),
              },
            };
          }),
      }),
      defineTool({
        name: 'read_planet_file',
        description:
          "Reads numbered lines of one committed text file of a planet's default branch, such as README.md, AGENTS.md or a source file: at most 400 lines from fromLine, with the file's line count. Cite what you use as path:line.",
        parameters: Schema.Struct({
          planet: PlanetName,
          path: Schema.String.annotate({
            description: 'The file, relative to the planet root, such as `src/sound/identify.ts`.',
          }),
          fromLine: Schema.optional(
            LineNumber.annotate({ description: 'The first line; 1 when absent.' }),
          ),
          toLine: Schema.optional(LineNumber.annotate({ description: 'The last line wanted.' })),
        }),
        run: ({ planet, path, fromLine, toLine }) =>
          Effect.gen(function* () {
            const file = yield* parsed(parseCodePath(path, 'path'));
            if (isDeniedPath(file))
              return yield* refuse(`${file} may hold secrets, so it is not read.`);
            const { planet: found, revision } = yield* codeOf(planet);
            const read = yield* planetsOutbound
              .readCodeFile(found, revision.commit, file, MAX_CODE_FILE_BYTES)
              .pipe(Effect.catch(gitRefusal(planet)));
            switch (read._tag) {
              case 'missing':
                return yield* refuse(
                  `${planet} has no file ${file} at ${revision.ref} ${shortCommit(revision.commit)}.`,
                );
              case 'symlink':
                return yield* refuse(`${file} is a symlink, which is not read.`);
              case 'tooLarge':
                return yield* refuse(
                  `${file} has ${read.size} bytes; a file over ${MAX_CODE_FILE_BYTES} bytes is not read.`,
                );
              case 'content': {
                if (isBinary(read.bytes))
                  return yield* refuse(`${file} is a binary file, which is not read.`);
                const excerpt = yield* parsed(
                  excerptLines(new TextDecoder().decode(read.bytes), fromLine, toLine),
                );
                return { output: { ...revisionFields(revision), path: file, ...excerpt } };
              }
            }
          }),
      }),
      defineTool({
        name: 'read_issue',
        description:
          'One issue of a planet, open or closed, by its number: its title, its whole body, its state and its page. Read an issue before proposing an edit to it.',
        parameters: Schema.Struct({ planet: PlanetName, number: IssueNumber }),
        run: ({ planet, number }) =>
          Effect.gen(function* () {
            const repository = yield* repositoryOf(planet);
            const issue = yield* forgeOutbound.issue(repository, number).pipe(
              Effect.catchTags({
                ...forgeRefusals,
                IssueNotFoundError: () => refuse(`${planet} has no issue #${number}.`),
              }),
            );
            if (issue.pull) return yield* refuse(`#${number} of ${planet} is a pull request.`);
            const { body, cut } = cutIssueBody(issue.body);
            yield* hooks.remember({
              planet,
              number,
              url: issue.url,
              title: issue.title,
              body,
              cut,
            });
            return {
              output: {
                number,
                title: issue.title,
                body,
                state: issue.state,
                url: issue.url,
                ...(cut
                  ? {
                      note: 'The body is cut because it is too long, so this issue cannot be edited here.',
                    }
                  : {}),
              },
            };
          }),
      }),
      defineTool({
        name: 'propose_issue',
        description:
          "Proposes an idea as an issue on a planet's forge. The owner sees it as a card, may edit it, and creates or discards it; you learn their decision in the next message. This ends your turn. Nothing is filed without the owner.",
        parameters: Schema.Struct({
          planet: PlanetName,
          title: Schema.String.annotate({ description: 'A short issue title.' }),
          body: Schema.String.annotate({
            description: 'The issue body in Markdown: the idea, why, and a rough shape.',
          }),
          images: Images,
          ...LaneParameters,
        }),
        run: ({ images: numbers = [], lane, laneReason, ...input }) =>
          Effect.gen(function* () {
            const proposed = parseProposedIssue(input);
            if (Result.isFailure(proposed)) return yield* refusal(proposed.failure);
            const images = yield* hooks.images(numbers);
            if (Result.isFailure(images)) return yield* refusal(images.failure);
            const { repository } = yield* findPlanet(proposed.success.planet);
            if (Option.isNone(repository)) {
              return yield* refuse(
                `${proposed.success.planet} has no forge Pocket Comms can reach, so no issue can be filed there.`,
              );
            }
            yield* hooks.propose(proposed.success, images.success, suggestionOf(lane, laneReason));
            return {
              output: 'The owner sees the proposal now. Wait for their decision.',
              pause: true,
            };
          }),
      }),
      defineTool({
        name: 'propose_issue_edit',
        description:
          'Proposes a new title and body for an existing issue you read with read_issue in this brainstorm. Send the whole new body, and keep every part of it the edit is not about. The owner sees the edit next to the current version, may change it, and applies or discards it; you learn their decision in the next message. This ends your turn. Nothing changes without the owner.',
        parameters: Schema.Struct({
          planet: PlanetName,
          number: IssueNumber,
          title: Schema.String.annotate({ description: "The issue's whole new title." }),
          body: Schema.String.annotate({ description: "The issue's whole new body in Markdown." }),
          images: Images,
          ...LaneParameters,
        }),
        run: ({ planet, number, images: numbers = [], lane, laneReason, ...text }) =>
          Effect.gen(function* () {
            const read = yield* hooks.readOf(planet, number);
            if (read === undefined) {
              return yield* refuse(
                `Read the issue #${number} of ${planet} with read_issue first, then propose the edit.`,
              );
            }
            if (read.cut) {
              return yield* refuse(
                `The body of the issue #${number} is too long to edit here, so nothing of it is lost.`,
              );
            }
            const edit = parseIssueEdit(text);
            if (Result.isFailure(edit)) return yield* refusal(edit.failure);
            const images = yield* hooks.images(numbers);
            if (Result.isFailure(images)) return yield* refusal(images.failure);
            yield* hooks.proposeEdit({
              ...edit.success,
              read,
              images: images.success,
              suggestedLane: suggestionOf(lane, laneReason),
            });
            return {
              output: 'The owner sees the edit now. Wait for their decision.',
              pause: true,
            };
          }),
      }),
      defineTool({
        name: 'search_notes',
        description:
          'The notes of the memory core: what the owner and the agents keep. Each by id, title, one-line summary, planet (null for every planet), tags and when it last changed. Filter by planet (its notes and those for every planet), by tag, or by text in the title, summary, tags or body. Search before you write a note, so nothing is kept twice.',
        parameters: Schema.Struct({
          planet: Schema.optional(PlanetName),
          tag: Schema.optional(
            Schema.String.annotate({ description: 'Only notes with this tag.' }),
          ),
          q: Schema.optional(
            Schema.String.annotate({ description: 'Text to find, ignoring case.' }),
          ),
        }),
        run: (filter) =>
          memory.notes(filter).pipe(
            Effect.catchTags(readRefusals),
            Effect.flatMap((list) =>
              list.configured
                ? Effect.succeed({
                    output: list.notes.map(({ id, title, summary, planet, tags, updated }) => ({
                      id,
                      title,
                      summary,
                      planet,
                      tags,
                      updated,
                    })),
                  })
                : readRefusals.MemoryCoreNotConfiguredError(),
            ),
          ),
      }),
      defineTool({
        name: 'read_note',
        description: 'One note of the memory core with its Markdown body.',
        parameters: Schema.Struct({ id: NoteId }),
        run: ({ id }) =>
          memory.note(id).pipe(
            Effect.map(({ links: _links, ...note }) => ({ output: note })),
            Effect.catchTags({
              ...readRefusals,
              NoteNotFoundError: () => refuse(`There is no note ${id}.`),
            }),
          ),
      }),
      defineTool({
        name: 'write_note',
        description:
          "Keeps knowledge worth keeping as a note in the memory core, at once: the owner's preferences, facts about their environment, decisions, research findings, gotchas of a planet or a tool. Search first; to change a note, read it and send the whole note again with replace: true. The body is Markdown that starts with a `# ` title; link other notes and to-dos as [[id]]. Never keep secrets.",
        parameters: Schema.Struct({
          id: NoteId,
          summary: Schema.String.annotate({
            description: 'One line, at most 200 characters, that says what the note holds.',
          }),
          planet: Schema.NullOr(PlanetName).annotate({
            description:
              'The planet the note is about, as list_planets names it; null for every planet.',
          }),
          tags: Schema.Array(Schema.String).annotate({
            description: 'At most 20 tags, each one word, such as docker or deploy.',
          }),
          body: Schema.String.annotate({ description: 'The whole note in Markdown.' }),
          replace: Schema.optional(
            Schema.Boolean.annotate({
              description:
                'True to replace the note with this id; false or none to make a new one.',
            }),
          ),
        }),
        run: ({ id, replace = false, ...input }) =>
          replace
            ? memory.replaceNote(id, input).pipe(
                Effect.as(`Replaced the note ${id}.`),
                Effect.catchTags({
                  ...writeRefusals,
                  MemoryCorePushError: notPushed(`Replaced the note ${id}.`),
                  NoteNotFoundError: () =>
                    refuse(`There is no note ${id}. Write it without replace to make it.`),
                }),
                Effect.map((output) => ({ output })),
              )
            : memory.createNote(id, input).pipe(
                Effect.as(`Wrote the new note ${id}.`),
                Effect.catchTags({
                  ...writeRefusals,
                  MemoryCorePushError: notPushed(`Wrote the new note ${id}.`),
                  NoteExistsError: () =>
                    refuse(
                      `A note ${id} exists. Read it and write it again with replace: true, keeping what still holds.`,
                    ),
                }),
                Effect.map((output) => ({ output })),
              ),
      }),
      defineTool({
        name: 'delete_note',
        description:
          'Deletes a note of the memory core that is wrong, out of date, or merged into another one, at once.',
        parameters: Schema.Struct({ id: NoteId }),
        run: ({ id }) =>
          memory.deleteNote(id).pipe(
            Effect.as(`Deleted the note ${id}.`),
            Effect.catchTags({
              ...readRefusals,
              MemoryCorePushError: notPushed(`Deleted the note ${id}.`),
              NoteNotFoundError: () => refuse(`There is no note ${id}.`),
            }),
            Effect.map((output) => ({ output })),
          ),
      }),
    ];
  };
});
