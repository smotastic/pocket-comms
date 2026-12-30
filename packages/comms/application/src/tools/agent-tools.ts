import {
  CLAUDE_MODELS,
  cutIssueBody,
  isFinished,
  isRunning,
  issueBranch,
  issueChangeSummary,
  issueHash,
  laneOfLabels,
  LANES,
  missionNeedsOwner,
  parseAdditionalInformation,
  parseIssueEdit,
  sendRefusal,
  workOnIssues,
  type InvalidInputError,
} from '@pocket-comms/comms-domain';
import { defineMcpTool, ToolRefusal, type McpToolDefinition } from '@smotastic/pocket-agent';
import * as Cause from 'effect/Cause';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as Option from 'effect/Option';
import * as Ref from 'effect/Ref';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import type { MissionDto } from '../dto/mission.dto.js';
import type {
  ForgeNotReachableError,
  ForgeUnavailableError,
  RepositoryGitError,
} from '../errors.js';
import { AgentsInbound } from '../ports/agents.inbound.port.js';
import { ForgeOutbound } from '../ports/forge.outbound.port.js';
import { IssuesInbound } from '../ports/issues.inbound.port.js';
import { MissionsInbound } from '../ports/missions.inbound.port.js';
import { MissionsOutbound } from '../ports/missions.outbound.port.js';
import { PlanetsInbound } from '../ports/planets.inbound.port.js';
import { RepositoriesOutbound } from '../ports/repositories.outbound.port.js';
import { makeIssuePlanet } from '../use-cases/issue-planet.js';
import { makeModelChoices } from '../use-cases/model-choices.js';
import { makePlanetRegistry } from '../use-cases/planet-registry.js';

// The tools Pocket Comms offers an outside agent's server, such as pocket-bridge, over its MCP
// server. They list the planets that can take an issue and a planet's open issues, create an issue
// at once, without the brainstorm and without approval, as the owner decided, send issues on
// missions once the owner approved, and read a planet's status. They read an issue's text and change
// it once the owner approved, and start an issue in a new worktree, without a mission, once the owner
// approved. They answer nothing of an agent but its name, branch and status, and no other data of
// Pocket Comms (ADRs 0030, 0035, 0036, 0037 and 0038).

/** How many forges are asked for descriptions at the same time. */
const DESCRIPTION_READS = 4;

/** How many issues one approval card reads from their forges at the same time. */
const ISSUE_READS = 4;

/** The most issues one `send_on_mission` takes. */
const MAX_SENT_ISSUES = 10;

/** How long a tool waits for its sends or its start; pocket-bridge stops waiting after 10 seconds. */
const ANSWER_WAIT = '8 seconds';

const refuse = (message: string) => Effect.fail(new ToolRefusal({ message }));

const refuseUnknown = (planet: string) =>
  refuse(`There is no planet ${planet}. Call list_planets for their names.`);

const needsOwner = (mission: MissionDto) => missionNeedsOwner(mission, mission.pausing === true);

/** What an outside agent's server reads of a mission; its outcome and output stay here. */
const missionStatus = (mission: MissionDto) => ({
  number: mission.issue.number,
  title: mission.issue.title,
  lane: mission.lane,
  state: mission.state,
  needsOwner: needsOwner(mission),
  versions: mission.versions ?? [],
});

/** Why a forge request failed, as the outside agent reads it. */
const forgeRefusals = {
  ForgeNotReachableError: (error: ForgeNotReachableError) =>
    refuse(error.reason ?? "The planet's forge cannot be used."),
  ForgeUnavailableError: (error: ForgeUnavailableError) =>
    refuse(`The forge cannot be reached: ${error.reason}`),
};

const refuseInvalid = (error: InvalidInputError) =>
  refuse(error.issues.map((issue) => issue.message).join(' '));

const refuseGit = (error: RepositoryGitError) => refuse(`git failed: ${error.reason}`);

const PlanetName = Schema.String.annotate({
  description: 'The name of a planet, as list_planets names it.',
});

const Title = Schema.String.check(
  Schema.makeFilter((title: string) => title.trim() !== '' || 'Give the issue a title.'),
).annotate({ description: "The issue's title: one short line." });

const IssueNumber = Schema.Int.check(Schema.isGreaterThan(0)).annotate({
  description: "The issue's number, as list_issues names it.",
});

const IssueToSend = Schema.Struct({
  planet: PlanetName,
  number: IssueNumber,
  lane: Schema.Literals(LANES).annotate({
    description:
      "The lane the owner named; when they named none, the issue's lane of list_issues; when it has none either, ask the owner first.",
  }),
});

type IssueToSend = (typeof IssueToSend)['Type'];

const nameOf = ({ planet, number }: Pick<IssueToSend, 'planet' | 'number'>) =>
  `${planet} #${number}`;

const IssuesToSend = Schema.Array(IssueToSend)
  .check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_SENT_ISSUES),
    Schema.makeFilter((issues: ReadonlyArray<IssueToSend>) => {
      const names = issues.map(nameOf);
      const twice = names.find((name, at) => names.indexOf(name) !== at);
      return twice === undefined || `${twice} is named twice.`;
    }),
  )
  .annotate({ description: `The issues, 1 to ${MAX_SENT_ISSUES}, in the order to send them.` });

const IssueUpdate = Schema.Struct({
  planet: PlanetName,
  number: IssueNumber,
  version: Schema.String.annotate({
    description: 'The `version` read_issue answered for the text you change.',
  }),
  title: Schema.optional(
    Schema.String.check(
      Schema.makeFilter((title: string) => !/[\r\n]/u.test(title) || 'The title is one line.'),
    ).annotate({ description: "The issue's whole new title; leave it out to keep the title." }),
  ),
  body: Schema.optional(
    Schema.String.annotate({
      description:
        "The issue's whole new description in Markdown, with every part of the old one that stays; leave it out to keep the description.",
    }),
  ),
});

type IssueUpdate = (typeof IssueUpdate)['Type'];

const RUNNING_WARNING = 'A mission on this issue is running. Its agent does not see this change.';

const IssueStart = Schema.Struct({
  planet: PlanetName,
  number: IssueNumber,
  notes: Schema.optional(
    Schema.String.annotate({
      description:
        "What the owner adds to the issue for this start only; it goes into the agent's first prompt. Leave it out when the owner added nothing.",
    }),
  ),
  model: Schema.optional(
    Schema.String.annotate({
      description: `Claude's model, only when the owner named one: ${CLAUDE_MODELS.map(({ id }) => id).join(', ')}. Leave it out for the owner's default.`,
    }),
  ),
});

type IssueStart = (typeof IssueStart)['Type'];

const UNCONFIRMED_START =
  "The start may still go on, so do not start the issue again now. Call planet_status in a moment: the agent's name holds the issue's number. When no agent shows after two minutes, the start failed: call start_issue again, which says why it cannot start.";

/** What became of a start: `incomplete` has a worktree, but its agent may not have the issue. */
type StartResult =
  | {
      readonly status: 'started' | 'incomplete';
      readonly branch: string;
      readonly agent?: string;
      readonly note?: string;
    }
  | { readonly status: 'unconfirmed'; readonly note: string };

/** What became of one issue of `send_on_mission`. */
type SendResult =
  | { readonly status: 'sent' | 'unconfirmed' }
  | { readonly status: 'not-sent'; readonly reason: string };

export const makeAgentTools = Effect.gen(function* () {
  const forgeOutbound = yield* ForgeOutbound;
  const agentsInbound = yield* AgentsInbound;
  const issuesInbound = yield* IssuesInbound;
  const missionsInbound = yield* MissionsInbound;
  const missionsOutbound = yield* MissionsOutbound;
  const planetsInbound = yield* PlanetsInbound;
  const repositoriesOutbound = yield* RepositoriesOutbound;
  const issuePlanet = yield* makeIssuePlanet;
  const { startModel } = yield* makeModelChoices;
  const registry = yield* makePlanetRegistry;

  /** The planet with its forge repository; a refusal says why there is none. */
  const forgePlanetOf = (name: string) =>
    Effect.gen(function* () {
      const { planet, repository, noForge } = yield* issuePlanet(name).pipe(
        Effect.catchTag('PlanetNotFoundError', () => refuseUnknown(name)),
      );
      if (Option.isNone(repository)) {
        return yield* refuse(
          `${name} has no forge Pocket Comms can reach. ${noForge ?? ''}`.trim(),
        );
      }
      return { planet, repository: repository.value };
    });

  const repositoryOf = (planet: string) =>
    Effect.map(forgePlanetOf(planet), ({ repository }) => repository);

  const refuseNoIssue = ({ planet, number }: Pick<IssueToSend, 'planet' | 'number'>) =>
    refuse(`${planet} has no issue #${number}. Call list_issues for its issues.`);

  /** The issue as its forge has it now, with its planet and repository. */
  const issueOf = (issue: Pick<IssueToSend, 'planet' | 'number'>) =>
    Effect.gen(function* () {
      const { planet, repository } = yield* forgePlanetOf(issue.planet);
      const current = yield* forgeOutbound
        .issue(repository, issue.number)
        .pipe(
          Effect.catchTags({ ...forgeRefusals, IssueNotFoundError: () => refuseNoIssue(issue) }),
        );
      return { planet, repository, current };
    });

  /** The issue as `issueOf` reads it; a pull request is refused. */
  const textIssueOf = (issue: Pick<IssueToSend, 'planet' | 'number'>) =>
    Effect.tap(issueOf(issue), ({ current }) =>
      current.pull ? refuse(`${nameOf(issue)} is a pull request.`) : Effect.void,
    );

  /**
   * A checked change of an open issue. The card and the approved call both make it, so what the
   * owner approved is checked again against the issue as it is at that moment.
   */
  const issueChange = (update: IssueUpdate) =>
    Effect.gen(function* () {
      const name = nameOf(update);
      const { repository, current } = yield* textIssueOf(update);
      if (current.state === 'closed') return yield* refuse(`${name} is closed.`);
      if (update.version !== issueHash(current.title, current.body)) {
        return yield* refuse(
          `The version is not the current one of ${name}. Call read_issue again and make the change on the text it answers.`,
        );
      }
      if (update.body !== undefined && cutIssueBody(current.body).cut) {
        return yield* refuse(
          `The description of ${name} is too long to change here, so nothing of it is lost.`,
        );
      }
      // A description that stays is not checked: a long one must not stop a new title.
      const edit = parseIssueEdit({
        title: update.title ?? current.title,
        body: update.body ?? '',
      });
      if (Result.isFailure(edit)) {
        return yield* refuse(edit.failure.issues.map((issue) => issue.message).join(' '));
      }
      const text = { title: edit.success.title, body: update.body ?? current.body };
      const summary = issueChangeSummary(name, current, text);
      if (summary === undefined) return yield* refuse(`This changes nothing of ${name}.`);
      const { missions } = yield* missionsOutbound.load;
      const running = missions.some(
        (mission) =>
          mission.planet === update.planet &&
          mission.issue.number === update.number &&
          isRunning(mission),
      );
      return { repository, url: current.url, text, summary, running };
    });

  /**
   * A checked start of an issue in a new worktree, with the card's text. The card and the approved
   * call both make it, so what the owner approved is checked again at that moment.
   */
  const issueStart = (start: IssueStart) =>
    Effect.gen(function* () {
      const name = nameOf(start);
      const notes = yield* Effect.fromResult(parseAdditionalInformation(start.notes));
      const model = yield* startModel('claude', start.model);
      const { planet, current } = yield* issueOf(start);
      const refusal = sendRefusal(yield* missionsOutbound.load, planet.name, current);
      if (refusal !== undefined) return yield* refuse(refusal);
      const worktrees = yield* repositoriesOutbound.worktrees(planet);
      const [work] = workOnIssues(worktrees, []).get(current.number) ?? [];
      if (work !== undefined) {
        return yield* refuse(
          `${name} has a worktree already, on the branch ${work.branch}. The owner can go on there in Pocket Comms.`,
        );
      }
      const branch = issueBranch(current);
      if (yield* repositoriesOutbound.branchExists(planet, branch)) {
        return yield* refuse(
          `The branch ${branch} exists already, so ${name} cannot start on it. The owner can start it on another branch in Pocket Comms.`,
        );
      }
      const summary = [
        `Start ${name} "${current.title}" now, without a mission:`,
        `Branch: ${branch}`,
        `Agent: Claude on ${model ?? 'its own default model'}`,
        ...(notes === undefined ? [] : ['Notes:', notes]),
      ].join('\n');
      return { branch, summary };
    }).pipe(Effect.catchTags({ InvalidInputError: refuseInvalid, RepositoryGitError: refuseGit }));

  /** Starts one issue as the app does, after every check of the card. */
  const startOne = (start: IssueStart) =>
    Effect.gen(function* () {
      const { planet, number, notes, model } = start;
      const { branch } = yield* issueStart(start);
      // The multiplexer is asked only once the worktree is there, so its failure leaves one.
      const withoutAgent = (reason: string) =>
        Effect.succeed<StartResult>({
          status: 'incomplete',
          branch,
          note: `The worktree is there, but no agent started: ${reason}`,
        });
      return yield* issuesInbound
        .implement({ planet, number, branch, additionalInformation: notes, model })
        .pipe(
          Effect.map(({ agent, markNote, ...created }): StartResult => {
            const note = [agent?.note, markNote].filter((each) => each !== undefined).join(' ');
            return {
              status: agent?.prompted === true ? 'started' : 'incomplete',
              branch: created.branch,
              ...(agent?.started === true ? { agent: agent.ref } : {}),
              ...(note === '' ? {} : { note }),
            };
          }),
          Effect.catchTags({
            ...forgeRefusals,
            PlanetNotFoundError: () => refuseUnknown(planet),
            NoForgeError: (error) =>
              refuse(error.reason ?? `${planet} has no forge Pocket Comms can reach.`),
            IssueNotFoundError: () => refuseNoIssue(start),
            IssueClosedError: () => refuse(`${nameOf(start)} is closed.`),
            BranchExistsError: () => refuse(`The branch ${branch} exists already.`),
            InvalidInputError: refuseInvalid,
            RepositoryGitError: refuseGit,
            MultiplexerUnavailableError: (error) => withoutAgent(error.reason),
            MultiplexerRejectedError: (error) => withoutAgent(error.message),
          }),
        );
    });

  /** An issue's line on the approval card, with its title from the forge. */
  const cardLine = (issue: IssueToSend) =>
    Effect.gen(function* () {
      const { title } = (yield* issueOf(issue)).current;
      return `- ${nameOf(issue)} "${title}": ${issue.lane === 'hop' ? 'hop' : 'full flight'}`;
    });

  /** Sends one issue as the app does; it never fails, so one issue does not stop the others. */
  const sendOne = ({ planet, number, lane }: IssueToSend): Effect.Effect<SendResult> => {
    const notSent = (reason: string) => Effect.succeed<SendResult>({ status: 'not-sent', reason });
    return missionsInbound.send(planet, number, lane).pipe(
      Effect.as<SendResult>({ status: 'sent' }),
      Effect.catchTags({
        MissionRefusedError: (error) => notSent(error.reason),
        MissionsStoreError: (error) => notSent(error.reason),
        PlanetNotFoundError: () => notSent(`There is no planet ${planet}.`),
        NoForgeError: (error) =>
          notSent(error.reason ?? `${planet} has no forge Pocket Comms can reach.`),
        ForgeNotReachableError: (error) =>
          notSent(error.reason ?? "The planet's forge cannot be used."),
        ForgeUnavailableError: (error) => notSent(`The forge cannot be reached: ${error.reason}`),
        IssueNotFoundError: () => notSent(`${planet} has no issue #${number}.`),
        InvalidInputError: (error) => notSent(error.issues.map((issue) => issue.message).join(' ')),
      }),
      // A broken send may have queued its mission, so nobody can say that it did not.
      Effect.catchCause((cause) =>
        Effect.logError('A send on a mission broke', Cause.pretty(cause)).pipe(
          Effect.as<SendResult>({ status: 'unconfirmed' }),
        ),
      ),
      Effect.tap((result) =>
        Effect.logInfo('An outside agent asked to send an issue on a mission').pipe(
          Effect.annotateLogs({ planet, issue: number, lane, status: result.status }),
        ),
      ),
    );
  };

  /** The planet's missions that run, wait in the mission queue or need the owner, in that order. */
  const missionsOf = (planet: string) =>
    Effect.map(missionsInbound.list, ({ running, queue, log }) =>
      [
        ...(running === undefined ? [] : [running]),
        ...queue,
        // The log has the newest first; what waits longest comes first here.
        ...log.filter(needsOwner).reverse(),
      ]
        .filter((mission) => mission.planet === planet)
        .map(missionStatus),
    );

  /** The planet's agents by name and status; none at all when the multiplexer does not answer. */
  const agentsOf = (planet: string) =>
    agentsInbound.overview.pipe(
      Effect.map(({ needsYou, groups }) => ({
        agents: [...needsYou, ...groups.flatMap((group) => group.agents)]
          .filter((agent) => agent.planet === planet)
          .map(({ ref, status }) => ({ name: ref, status })),
      })),
      Effect.catchTag('MultiplexerUnavailableError', () => Effect.succeed({})),
    );

  const tools: ReadonlyArray<McpToolDefinition> = [
    defineMcpTool({
      name: 'list_planets',
      description:
        "The owner's planets that can take an issue, each with the short description of its repository. Find the planet an idea belongs to here; when none fits clearly, ask the owner.",
      parameters: Schema.Struct({}),
      readOnly: true,
      run: () =>
        Effect.gen(function* () {
          const planets = yield* registry.planets;
          const listed = yield* Effect.forEach(
            planets,
            (planet) =>
              Effect.gen(function* () {
                const { repository } = yield* issuePlanet(planet.name);
                if (Option.isNone(repository)) return [];
                const description = yield* forgeOutbound
                  .repositoryDescription(repository.value)
                  .pipe(
                    Effect.map(Option.getOrElse(() => '')),
                    Effect.orElseSucceed(() => ''),
                  );
                return [{ name: planet.name, description }];
              }).pipe(Effect.catchTag('PlanetNotFoundError', () => Effect.succeed([]))),
            { concurrency: DESCRIPTION_READS },
          );
          return { output: { planets: listed.flat() } };
        }),
    }),
    defineMcpTool({
      name: 'create_issue',
      description:
        "Creates an issue on a planet's forge at once and answers its number and link. Call list_planets first for the planet's name. When the owner wants work on it to begin, they choose: start_issue starts it now in a new worktree, send_on_mission queues it for a mission.",
      parameters: Schema.Struct({
        planet: PlanetName,
        title: Title,
        body: Schema.String.annotate({
          description: "The issue's text in Markdown: the idea, why it matters, what done means.",
        }),
      }),
      run: ({ planet, title, body }) =>
        Effect.gen(function* () {
          const repository = yield* repositoryOf(planet);
          const created = yield* forgeOutbound
            .createIssue(repository, { title: title.trim(), body })
            .pipe(Effect.catchTags(forgeRefusals));
          yield* Effect.logInfo('An outside agent created an issue').pipe(
            Effect.annotateLogs({ planet, issue: created.number }),
          );
          return { output: { number: created.number, url: created.url } };
        }),
    }),
    defineMcpTool({
      name: 'list_issues',
      description:
        "A planet's open issues, each with its number, title and link; `lane` is the lane its label names, `hop` or `full-flight`, or empty; `mission` is the state of the mission it is on, or empty. Find the issue the owner means here; when none fits clearly, ask the owner.",
      parameters: Schema.Struct({ planet: PlanetName }),
      readOnly: true,
      run: ({ planet }) =>
        Effect.gen(function* () {
          const repository = yield* repositoryOf(planet);
          const open = yield* forgeOutbound
            .openIssues(repository)
            .pipe(Effect.catchTags(forgeRefusals));
          const { missions } = yield* missionsOutbound.load;
          const unfinished = new Map(
            missions
              .filter((mission) => mission.planet === planet && !isFinished(mission))
              .map((mission) => [mission.issue.number, mission.state]),
          );
          const issues = open
            .filter((issue) => !issue.pull)
            .map(({ number, title, url, labels }) => ({
              number,
              title,
              url,
              lane: laneOfLabels(labels) ?? '',
              mission: unfinished.get(number) ?? '',
            }));
          return { output: { issues } };
        }),
    }),
    defineMcpTool({
      name: 'send_on_mission',
      description: `Sends issues on missions once the owner approved: an agent then carries out each issue on its own, on a full flight or a hop, when its turn in the mission queue comes. To queue an issue means this tool; start_issue starts one at once without a mission. Takes 1 to ${MAX_SENT_ISSUES} issues of one or more planets in one call. Call list_issues first for the numbers. The answer says for each issue whether it was sent, not sent and why, or is unconfirmed.`,
      parameters: Schema.Struct({ issues: IssuesToSend }),
      approval: {
        summary: ({ issues }) =>
          Effect.map(Effect.forEach(issues, cardLine, { concurrency: ISSUE_READS }), (lines) =>
            [
              `Send ${issues.length} ${issues.length === 1 ? 'issue' : 'issues'} on a mission:`,
              ...lines,
            ].join('\n'),
          ),
      },
      run: ({ issues }) =>
        Effect.gen(function* () {
          const results = yield* Ref.make<ReadonlyArray<SendResult>>([]);
          // Detached, so neither the wait's end nor a caller that hangs up stops a send halfway.
          const sending = yield* Effect.forEach(
            issues,
            (issue) =>
              Effect.flatMap(sendOne(issue), (result) =>
                Ref.update(results, (done) => [...done, result]),
              ),
            { discard: true },
          ).pipe(Effect.forkDetach);
          yield* Fiber.join(sending).pipe(Effect.timeoutOption(ANSWER_WAIT));
          const done = yield* Ref.get(results);
          const answered = issues.map(({ planet, number }, at) => ({
            planet,
            number,
            ...(done[at] ?? { status: 'unconfirmed' as const }),
          }));
          return {
            output: {
              issues: answered,
              ...(answered.some(({ status }) => status === 'unconfirmed')
                ? {
                    note: 'The sending of an unconfirmed issue may still go on. Call list_issues in a moment: an issue that was sent has a mission.',
                  }
                : {}),
            },
          };
        }),
    }),
    defineMcpTool({
      name: 'planet_status',
      description:
        'What happens on a planet now: `missions` that run, wait in the mission queue or need the owner, in that order, each with its state and released versions; `agents` by name and status, left out when they cannot be read; `autonomy`, the level the owner chose and the one in effect; and `preflight`, whether the planet is ready for missions, whether it deploys them, and each check with its reason.',
      parameters: Schema.Struct({ planet: PlanetName }),
      readOnly: true,
      run: ({ planet }) =>
        Effect.gen(function* () {
          const [{ autonomy, result, checks, deploy }, missions, agents] = yield* Effect.all(
            [
              planetsInbound
                .preflight(planet)
                .pipe(Effect.catchTag('PlanetNotFoundError', () => refuseUnknown(planet))),
              missionsOf(planet),
              agentsOf(planet),
            ],
            { concurrency: 'unbounded' },
          );
          return {
            output: {
              missions,
              ...agents,
              autonomy: { chosen: autonomy.chosen, effective: autonomy.effective },
              preflight: {
                result,
                deploys: deploy.deploys,
                checks: checks.map(({ check, passed, reason }) => ({ check, passed, reason })),
              },
            },
          };
        }),
    }),
    defineMcpTool({
      name: 'read_issue',
      description:
        'One issue of a planet, open or closed, with its title, its description in `body`, its state, its link and the `version` of its text. Read an issue before you change it with update_issue.',
      parameters: Schema.Struct({ planet: PlanetName, number: IssueNumber }),
      readOnly: true,
      run: (issue) =>
        Effect.map(textIssueOf(issue), ({ current: { number, title, state, url, ...rest } }) => {
          const { body, cut } = cutIssueBody(rest.body);
          return {
            output: {
              number,
              title,
              body,
              state,
              url,
              version: issueHash(title, rest.body),
              ...(cut
                ? {
                    note: 'The description is cut because it is too long, so it cannot be changed here. The title can.',
                  }
                : {}),
            },
          };
        }),
    }),
    defineMcpTool({
      name: 'update_issue',
      description:
        'Changes the title, the description or both of one open issue once the owner approved. Find the issue with list_issues and read it with read_issue first. Send the whole new description and keep every part of it that the owner does not want to change. Labels and comments stay as they are.',
      parameters: IssueUpdate,
      approval: {
        summary: (update) =>
          Effect.map(issueChange(update), ({ summary, running }) =>
            running ? `${summary}\n${RUNNING_WARNING}` : summary,
          ),
      },
      run: (update) =>
        Effect.gen(function* () {
          const { planet, number } = update;
          const { repository, url, text, running } = yield* issueChange(update);
          yield* forgeOutbound.updateIssue(repository, number, text).pipe(
            Effect.catchTags({
              ...forgeRefusals,
              IssueNotFoundError: () => refuseNoIssue(update),
            }),
          );
          yield* Effect.logInfo('An outside agent changed an issue').pipe(
            Effect.annotateLogs({ planet, issue: number }),
          );
          return { output: { number, url, ...(running ? { note: RUNNING_WARNING } : {}) } };
        }),
    }),
    defineMcpTool({
      name: 'start_issue',
      description:
        "Starts one open issue now in a new worktree, without a mission, once the owner approved: a Claude agent gets the issue as its first prompt and the owner follows its work. For work that waits in the mission queue and runs on its own, use send_on_mission; when it is not clear which of the two the owner wants, ask. Call list_issues first for the number, or use the one create_issue answered. The answer's `status` is `started`, `incomplete` when the worktree is there but the agent may not have the issue, or `unconfirmed`.",
      parameters: IssueStart,
      approval: { summary: (start) => Effect.map(issueStart(start), ({ summary }) => summary) },
      run: (start) =>
        Effect.gen(function* () {
          const { planet, number } = start;
          const log = (status: string) =>
            Effect.logInfo('An outside agent asked to start an issue').pipe(
              Effect.annotateLogs({ planet, issue: number, status }),
            );
          const unconfirmed: StartResult = { status: 'unconfirmed', note: UNCONFIRMED_START };
          // Detached, so neither the wait's end nor a caller that hangs up stops a start halfway.
          const starting = yield* startOne(start).pipe(
            // A broken start may have made its worktree, so nobody can say that it did not.
            Effect.catchDefect((defect) =>
              Effect.logError('A start of an issue broke', defect).pipe(Effect.as(unconfirmed)),
            ),
            Effect.tap((result) => log(result.status)),
            Effect.tapError((refusal) => log(`refused: ${refusal.message}`)),
            Effect.forkDetach,
          );
          const ended = yield* Fiber.join(starting).pipe(Effect.timeoutOption(ANSWER_WAIT));
          const { status, ...rest } = Option.getOrElse(ended, () => unconfirmed);
          return { output: { status, planet, number, ...rest } };
        }),
    }),
  ];
  return tools;
});
