import {
  cutIssueBody,
  isFinished,
  isRunning,
  issueChangeSummary,
  issueHash,
  laneOfLabels,
  LANES,
  missionNeedsOwner,
  parseIssueEdit,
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
import type { ForgeNotReachableError, ForgeUnavailableError } from '../errors.js';
import { AgentsInbound } from '../ports/agents.inbound.port.js';
import { ForgeOutbound } from '../ports/forge.outbound.port.js';
import { MissionsInbound } from '../ports/missions.inbound.port.js';
import { MissionsOutbound } from '../ports/missions.outbound.port.js';
import { PlanetsInbound } from '../ports/planets.inbound.port.js';
import { makeIssuePlanet } from '../use-cases/issue-planet.js';
import { makePlanetRegistry } from '../use-cases/planet-registry.js';

// The tools Pocket Comms offers an outside agent's server, such as pocket-bridge, over its MCP
// server. They list the planets that can take an issue and a planet's open issues, create an issue
// at once, without the brainstorm and without approval, as the owner decided, send issues on
// missions once the owner approved, and read a planet's status. They read an issue's text and change
// it once the owner approved. They answer nothing of an agent but its name and status, and no other
// data of Pocket Comms (ADRs 0030, 0035, 0036 and 0037).

/** How many forges are asked for descriptions at the same time. */
const DESCRIPTION_READS = 4;

/** How many issues one approval card reads from their forges at the same time. */
const ISSUE_READS = 4;

/** The most issues one `send_on_mission` takes. */
const MAX_SENT_ISSUES = 10;

/** How long `send_on_mission` waits for its sends; pocket-bridge stops waiting after 10 seconds. */
const SEND_WAIT = '8 seconds';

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

/** What became of one issue of `send_on_mission`. */
type SendResult =
  | { readonly status: 'sent' | 'unconfirmed' }
  | { readonly status: 'not-sent'; readonly reason: string };

export const makeAgentTools = Effect.gen(function* () {
  const forgeOutbound = yield* ForgeOutbound;
  const agentsInbound = yield* AgentsInbound;
  const missionsInbound = yield* MissionsInbound;
  const missionsOutbound = yield* MissionsOutbound;
  const planetsInbound = yield* PlanetsInbound;
  const issuePlanet = yield* makeIssuePlanet;
  const registry = yield* makePlanetRegistry;

  /** The planet's forge repository; a refusal says why there is none. */
  const repositoryOf = (planet: string) =>
    Effect.gen(function* () {
      const { repository, noForge } = yield* issuePlanet(planet).pipe(
        Effect.catchTag('PlanetNotFoundError', () => refuseUnknown(planet)),
      );
      if (Option.isNone(repository)) {
        return yield* refuse(
          `${planet} has no forge Pocket Comms can reach. ${noForge ?? ''}`.trim(),
        );
      }
      return repository.value;
    });

  const refuseNoIssue = ({ planet, number }: Pick<IssueToSend, 'planet' | 'number'>) =>
    refuse(`${planet} has no issue #${number}. Call list_issues for its issues.`);

  /** The issue as its forge has it now, with its repository. */
  const issueOf = (issue: Pick<IssueToSend, 'planet' | 'number'>) =>
    Effect.gen(function* () {
      const repository = yield* repositoryOf(issue.planet);
      const current = yield* forgeOutbound
        .issue(repository, issue.number)
        .pipe(
          Effect.catchTags({ ...forgeRefusals, IssueNotFoundError: () => refuseNoIssue(issue) }),
        );
      return { repository, current };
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
        "Creates an issue on a planet's forge at once and answers its number and link. Call list_planets first for the planet's name.",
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
      description: `Sends issues on missions once the owner approved: an agent then carries out each issue on its own, on a full flight or a hop. Takes 1 to ${MAX_SENT_ISSUES} issues of one or more planets in one call. Call list_issues first for the numbers. The answer says for each issue whether it was sent, not sent and why, or is unconfirmed.`,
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
          yield* Fiber.join(sending).pipe(Effect.timeoutOption(SEND_WAIT));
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
  ];
  return tools;
});
