import { Problems, ValidationMiddleware } from '@pocket-comms/contracts-problem-details';
import * as Schema from 'effect/Schema';
import { PushApiGroup } from '@smotastic/pocket-push';
import { ChatEntry, chatStreamEvent } from '@smotastic/pocket-agent/chat';
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSchema,
  HttpApiSecurity,
  OpenApi,
} from 'effect/http-api';
import * as Context from 'effect/Context';
import type * as Redacted from 'effect/Redacted';

// Wire schemas of the comms API v1. Every field carries a description and an example, because
// the published documents are linted for both.

export const AgentParam = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9:._-]{1,100}$/u),
).annotate({
  description: "The agent's Herdr name, or its pane id when it has none.",
  examples: ['kirk-ingestor-mvp'],
});

// An optional member: the annotations sit on the member itself, where the document lint looks.
const optional = <S extends Schema.Top>(
  schema: S,
  annotations: { readonly description: string; readonly examples: ReadonlyArray<S['Type']> },
) => Schema.optionalKey(Schema.UndefinedOr(schema).annotate(annotations));

const Millis = Schema.Int.annotate({
  description: 'A moment in epoch milliseconds.',
  examples: [1793391381245],
});

export const AgentStatus = Schema.Literals([
  'working',
  'blocked',
  'done',
  'idle',
  'unknown',
]).annotate({
  description: 'What the agent is doing, as Herdr reports it. `blocked` waits for an answer.',
  examples: ['working'],
});

export const SubagentParam = Schema.String.check(Schema.isPattern(/^[a-z0-9]{1,64}$/u)).annotate({
  description: "A subagent's id, as Claude Code names it.",
  examples: ['a0123456789abcdef'],
});

export const BackgroundItem = Schema.Struct({
  id: Schema.String.annotate({
    description: 'The tool call that started it.',
    examples: ['toolu_01G3T6'],
  }),
  kind: Schema.Literals(['shell', 'monitor', 'subagent']).annotate({
    description: 'A command, a monitor or a subagent.',
    examples: ['shell'],
  }),
  description: Schema.String.annotate({
    description: 'What it does, as the tool call describes it.',
    examples: ['Wait for CI'],
  }),
  startedAt: Millis.annotate({ description: 'When it started, in epoch milliseconds.' }),
  inBackground: Schema.Boolean.annotate({
    description: 'False only for a subagent the agent waits on before it continues.',
    examples: [true],
  }),
  expiresAt: optional(Millis, {
    description: 'When a monitor stops by itself, in epoch milliseconds.',
    examples: [1793391981245],
  }),
  subagent: optional(SubagentParam, {
    description: "A subagent's id, once known; it opens the subagent's conversation.",
    examples: ['a0123456789abcdef'],
  }),
}).annotate({
  identifier: 'BackgroundItem',
  description: 'Work an agent left running while it carries on or waits at its prompt.',
});

export const Agent = Schema.Struct({
  ref: AgentParam,
  paneId: Schema.String.annotate({ description: "The agent's Herdr pane.", examples: ['wJ:p1'] }),
  name: optional(Schema.String, { description: "The agent's Herdr name.", examples: ['kirk'] }),
  kind: optional(Schema.String, {
    description: 'The agent program Herdr detected.',
    examples: ['claude'],
  }),
  format: optional(Schema.Literals(['claude', 'pi']), {
    description: 'The session format the app shows as a chat; missing for a screen-only agent.',
    examples: ['claude'],
  }),
  status: AgentStatus,
  title: Schema.String.annotate({
    description: 'The terminal title, without the status glyph.',
    examples: ['Pocket-home ingestor MVP discussion'],
  }),
  cwd: optional(Schema.String, {
    description: "The agent's working directory.",
    examples: ['/Users/me/.herdr/worktrees/pocket-home/feat-ingestor-mvp'],
  }),
  workspace: Schema.String.annotate({
    description: "The label of the agent's Herdr workspace.",
    examples: ['ingestor-mvp'],
  }),
  planet: optional(Schema.String, {
    description: "The repository of the agent's workspace; missing puts the agent under Other.",
    examples: ['pocket-home'],
  }),
  worktree: optional(Schema.String, {
    description: 'The workspace label of a linked worktree; missing for a main checkout.',
    examples: ['ingestor-mvp'],
  }),
  changedAt: Millis.annotate({
    description: 'When the agent last changed, in epoch milliseconds.',
  }),
  needsYou: Schema.Boolean.annotate({
    description:
      'Blocked, or done with a completion the owner has not seen yet and no background work running.',
    examples: [false],
  }),
  background: Schema.Array(BackgroundItem).annotate({
    description: 'The background work still running, oldest first.',
    examples: [[]],
  }),
}).annotate({ identifier: 'Agent', description: 'A live agent.' });

const Agents = Schema.Array(Agent).annotate({
  description: 'Agents in Herdr order.',
  examples: [[]],
});

export const Overview = Schema.Struct({
  needsYou: Agents.annotate({
    description: 'Blocked agents, then done agents whose result the owner has not seen.',
  }),
  groups: Schema.Array(
    Schema.Struct({
      key: Schema.String.annotate({
        description: "The repository's key, or `other` for every workspace without a planet.",
        examples: ['/Users/me/code/pocket-home/.git'],
      }),
      name: Schema.String.annotate({
        description: 'The repository or workspace name.',
        examples: ['pocket-home'],
      }),
      agents: Agents,
    }).annotate({ identifier: 'OverviewGroup', description: 'The agents of one repository.' }),
  ).annotate({
    description: 'Every other agent by repository, in workspace order.',
    examples: [[]],
  }),
}).annotate({ identifier: 'Overview', description: 'Every live agent, sorted for the owner.' });

export const Multiplexer = Schema.Literals(['herdr', 'hc']).annotate({
  identifier: 'Multiplexer',
  description: 'The program that runs the agents: the Herdr TUI or herdr-core (`hc`).',
  examples: ['herdr'],
});

const multiplexerField = Multiplexer.annotate({
  description: 'The multiplexer the server works with, so the app can name it.',
});

export const OverviewState = Schema.Union([
  Schema.Struct({
    _tag: Schema.tag('Available').annotate({
      description: 'The multiplexer answers.',
      examples: ['Available'],
    }),
    multiplexer: multiplexerField,
    overview: Overview,
  }),
  Schema.Struct({
    _tag: Schema.tag('Unavailable').annotate({
      description: 'The multiplexer cannot be reached.',
      examples: ['Unavailable'],
    }),
    multiplexer: multiplexerField,
    reason: Schema.String.annotate({
      description: 'Why the multiplexer cannot be reached.',
      examples: ['connect ENOENT /Users/me/.config/herdr/herdr.sock'],
    }),
  }),
]).annotate({
  identifier: 'OverviewState',
  description: 'The overview, or why the multiplexer cannot be reached.',
});

export const ImageId = Schema.String.check(Schema.isPattern(/^[a-z2-7]{26}$/u)).annotate({
  description: 'The id the server gave an uploaded image.',
  examples: ['k5w3x7q2m4n6p3r2s4t6v5x2z4'],
});

const imageIds = optional(Schema.Array(ImageId).check(Schema.isMaxLength(5)), {
  description: 'Up to five uploaded images; their paths follow the text, one per line.',
  examples: [['k5w3x7q2m4n6p3r2s4t6v5x2z4']],
});

const id = Schema.String.annotate({ description: 'The id of the entry.', examples: ['u-1'] });
const at = Millis.annotate({ description: 'When the entry was written, in epoch milliseconds.' });

export const ConversationEntry = Schema.Union([
  Schema.Struct({
    type: Schema.tag('user').annotate({ description: "The owner's prompt.", examples: ['user'] }),
    id,
    at,
    text: Schema.String.annotate({
      description: "The owner's prompt, without the paths of its attached images.",
      examples: ['Run the tests'],
    }),
    images: optional(Schema.Array(ImageId), {
      description: 'The images the prompt attached, by id, in order.',
      examples: [['k5w3x7q2m4n6p3r2s4t6v5x2z4']],
    }),
  }),
  Schema.Struct({
    type: Schema.tag('assistant').annotate({
      description: 'A reply of the agent.',
      examples: ['assistant'],
    }),
    id,
    at,
    text: Schema.String.annotate({ description: 'The reply as Markdown.', examples: ['Done.'] }),
    replies: optional(Schema.Array(Schema.String), {
      description:
        'The short replies the message clearly calls for, such as the choices it offers; left out when the expected answer is unclear.',
      examples: [['Approved', 'No, revise']],
    }),
  }),
  Schema.Struct({
    type: Schema.tag('tool').annotate({ description: 'One tool call.', examples: ['tool'] }),
    id,
    at,
    verb: Schema.Literals([
      'Ran',
      'Edited',
      'Wrote',
      'Read',
      'Searched',
      'Fetched',
      'Delegated',
      'Used',
    ]).annotate({ description: 'What the tool call did.', examples: ['Ran'] }),
    target: optional(Schema.String, {
      description: 'The file, command or name it worked on.',
      examples: ['pnpm test'],
    }),
    added: optional(Schema.Int, { description: 'Lines an edit added.', examples: [12] }),
    removed: optional(Schema.Int, { description: 'Lines an edit removed.', examples: [3] }),
    subagent: optional(SubagentParam, {
      description: 'The subagent a delegation started, once known; it opens its conversation.',
      examples: ['a0123456789abcdef'],
    }),
    questions: optional(
      Schema.Array(
        Schema.Struct({
          header: optional(Schema.String, {
            description: 'A short label of the question.',
            examples: ['Stack'],
          }),
          text: Schema.String.annotate({
            description: 'The question.',
            examples: ['Keep Effect as the backend stack?'],
          }),
          answer: optional(Schema.String, {
            description: 'The chosen option, several joined with ", ", or what the owner typed.',
            examples: ['Keep Effect'],
          }),
          options: optional(
            Schema.Array(
              Schema.Struct({
                label: Schema.String.annotate({
                  description: 'The option as offered.',
                  examples: ['Keep Effect'],
                }),
                description: optional(Schema.String, {
                  description: 'What choosing it means.',
                  examples: ['The backend stays on Effect.'],
                }),
              }).annotate({ identifier: 'QuestionOption', description: 'One offered option.' }),
            ),
            {
              description:
                'The options offered, in order; their indexes answer the question. Left out when they cannot be read.',
              examples: [[{ label: 'Keep Effect' }, { label: 'Drop it' }]],
            },
          ),
          multiple: optional(Schema.Boolean, {
            description: 'Several options may be chosen; given together with `options`.',
            examples: [false],
          }),
          previews: optional(Schema.Boolean, {
            description:
              "The options show previews; Claude's dialog then offers no own answer. Left out otherwise.",
            examples: [true],
          }),
        }).annotate({ identifier: 'Question', description: 'One question and its answer.' }),
      ),
      {
        description:
          'The questions the call asked the owner, in order: `pending` while they wait, `ok` once answered, `error` when never answered.',
        examples: [[{ header: 'Stack', text: 'Keep Effect?', answer: 'Keep Effect' }]],
      },
    ),
    outcome: Schema.Literals(['ok', 'error', 'pending']).annotate({
      description: 'How the call ended; `pending` while it runs.',
      examples: ['ok'],
    }),
  }),
]).annotate({ identifier: 'ConversationEntry', description: 'One entry of the conversation.' });

const Entries = Schema.Array(ConversationEntry).annotate({
  description: 'Entries, oldest first.',
  examples: [[]],
});
const CurrentStep = Schema.String.annotate({
  description: 'What a working agent does now.',
  examples: ['Running pnpm test…'],
});

export const Conversation = Schema.Struct({ entries: Entries, currentStep: CurrentStep }).annotate({
  identifier: 'Conversation',
  description: 'The latest entries of the agent’s session.',
});

export const AgentEvent = Schema.Union([
  Schema.Struct({
    type: Schema.tag('agent').annotate({ description: 'The agent changed.', examples: ['agent'] }),
    agent: Agent,
  }),
  Schema.Struct({
    type: Schema.tag('entries').annotate({
      description: 'Entries arrived or changed.',
      examples: ['entries'],
    }),
    reset: Schema.Boolean.annotate({
      description: 'The entries replace the ones the reader holds: the first event of a session.',
      examples: [true],
    }),
    entries: Entries,
    currentStep: CurrentStep,
  }),
]).annotate({ identifier: 'AgentEvent', description: 'One update of an open conversation.' });

const SubagentFields = {
  id: SubagentParam,
  description: Schema.String.annotate({
    description: 'What the parent asked it to do, in a few words.',
    examples: ['Review the diff'],
  }),
  agentType: optional(Schema.String, {
    description: 'The kind of subagent, when known.',
    examples: ['general-purpose'],
  }),
  running: Schema.Boolean.annotate({ description: 'Whether it still runs.', examples: [true] }),
  inBackground: Schema.Boolean.annotate({
    description: 'False for a subagent its parent waits on.',
    examples: [true],
  }),
};

export const SubagentInfo = Schema.Struct(SubagentFields).annotate({
  identifier: 'SubagentInfo',
  description: 'A subagent of an agent.',
});

export const Subagent = Schema.Struct({
  ...SubagentFields,
  entries: Entries,
  currentStep: CurrentStep,
}).annotate({
  identifier: 'Subagent',
  description: 'A subagent of an agent, with the latest entries of its own conversation.',
});

export const SubagentEvent = Schema.Union([
  Schema.Struct({
    type: Schema.tag('subagent').annotate({
      description: 'The subagent changed, such as when it ended.',
      examples: ['subagent'],
    }),
    subagent: SubagentInfo,
  }),
  Schema.Struct({
    type: Schema.tag('entries').annotate({
      description: 'Entries arrived or changed.',
      examples: ['entries'],
    }),
    reset: Schema.Boolean.annotate({
      description: 'The entries replace the ones the reader holds: the first event.',
      examples: [true],
    }),
    entries: Entries,
    currentStep: CurrentStep,
  }),
]).annotate({
  identifier: 'SubagentEvent',
  description: "One update of an open subagent's conversation.",
});

export const Screen = Schema.Struct({
  text: Schema.String.annotate({
    description: "The pane's visible screen with its ANSI escape sequences.",
    examples: ['\u001b[1mAllow command?\u001b[0m'],
  }),
}).annotate({ identifier: 'Screen', description: "The agent's terminal screen." });

/** The keys the app sends; the service accepts no other. */
export const KEYS = [
  '1',
  '2',
  '3',
  'up',
  'down',
  'left',
  'right',
  'enter',
  'esc',
  'ctrl+c',
  'pageup',
  'pagedown',
] as const;

export const PromptRequest = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(20_000)).annotate({
    description: 'The prompt; it is sent trimmed and must not be blank unless images are attached.',
    examples: ['Run the tests and fix what fails.'],
  }),
  imageIds,
}).annotate({ identifier: 'PromptRequest', description: 'A prompt for the agent.' });

export const KeysRequest = Schema.Struct({
  keys: Schema.Array(
    Schema.Literals(KEYS).annotate({ description: 'One key.', examples: ['enter'] }),
  )
    .check(Schema.isMinLength(1), Schema.isMaxLength(8))
    .annotate({ description: 'One to eight keys, pressed in order.', examples: [['1']] }),
}).annotate({ identifier: 'KeysRequest', description: 'Key presses for the agent.' });

export const TypeRequest = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(2_000)).annotate({
    description:
      'The text; it is sent trimmed, with each line break as a space, and must not be blank.',
    examples: ['Use SQLite instead'],
  }),
}).annotate({ identifier: 'TypeRequest', description: 'Text to type into a waiting dialog.' });

export const AnswerRequest = Schema.Struct({
  call: Schema.String.annotate({
    description: "The waiting question call: its conversation entry's id.",
    examples: ['toolu_01ABC'],
  }),
  answers: Schema.Array(
    Schema.Array(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)))
      .check(Schema.isMaxLength(4))
      .annotate({
        description: "The indexes of the question's chosen options, from 0.",
        examples: [[2]],
      }),
  )
    .check(Schema.isMinLength(1), Schema.isMaxLength(4))
    .annotate({
      description: "One list per question of the call, in the call's order.",
      examples: [[[2], [0, 2]]],
    }),
  texts: optional(
    Schema.Array(Schema.String.check(Schema.isMaxLength(2_000)))
      .check(Schema.isMaxLength(4))
      .annotate({
        description:
          "The owner's own answer for each question, typed into the dialog's row for it; empty for none.",
        examples: [['', 'Medium']],
      }),
    {
      description:
        "One own answer per question of the call, in the call's order; left out for none. A single choice takes an option or an own answer, a multiple choice both.",
      examples: [['', 'Medium']],
    },
  ),
}).annotate({
  identifier: 'AnswerRequest',
  description: "The owner's answer to a waiting question.",
});

export const ChatRequest = Schema.Struct({
  call: Schema.String.annotate({
    description: "The waiting question call: its conversation entry's id.",
    examples: ['toolu_01ABC'],
  }),
}).annotate({
  identifier: 'ChatRequest',
  description: 'Chat about this for a waiting question, instead of answering it.',
});

export const ActivityAgent = Schema.Struct({
  ref: AgentParam,
  paneId: Schema.String.annotate({ description: "The agent's Herdr pane.", examples: ['wJ:p1'] }),
  name: optional(Schema.String, { description: "The agent's Herdr name.", examples: ['kirk'] }),
  workspace: Schema.String.annotate({
    description: "The label of the agent's Herdr workspace.",
    examples: ['ingestor-mvp'],
  }),
  planet: optional(Schema.String, {
    description: "The repository of the agent's workspace.",
    examples: ['pocket-home'],
  }),
  worktree: optional(Schema.String, {
    description: 'The workspace label of a linked worktree; missing for a main checkout.',
    examples: ['ingestor-mvp'],
  }),
}).annotate({
  identifier: 'ActivityAgent',
  description: 'The agent an event is about, as it was when the event happened.',
  examples: [
    {
      ref: 'kirk',
      paneId: 'wJ:p1',
      name: 'kirk',
      workspace: 'ingestor-mvp',
      planet: 'pocket-home',
      worktree: 'ingestor-mvp',
    },
  ],
});

const activityFields = {
  id: Schema.String.annotate({
    description: 'The id of the event.',
    examples: ['0c6f5bd2-5a3e-4f7a-9d61-1f0f6f1c2a3b'],
  }),
  at: Millis.annotate({ description: 'When it happened, in epoch milliseconds.' }),
  agent: ActivityAgent,
  live: Schema.Boolean.annotate({
    description: 'Whether the agent still runs, so its conversation can open.',
    examples: [true],
  }),
};

const activityType = <T extends string>(type: T, description: string) =>
  Schema.tag(type).annotate({ description, examples: [type] });

export const ActivityEvent = Schema.Union([
  Schema.Struct({
    type: activityType('appeared', 'A new agent showed up in Herdr.'),
    ...activityFields,
  }),
  Schema.Struct({ type: activityType('gone', 'The agent left Herdr.'), ...activityFields }),
  Schema.Struct({
    type: activityType('status', 'The agent started working, needs the owner, or finished.'),
    ...activityFields,
    status: Schema.Literals(['working', 'blocked', 'done']).annotate({
      description: 'The status the agent changed to.',
      examples: ['done'],
    }),
  }),
  Schema.Struct({
    type: activityType('prompt', 'The owner sent a prompt from the app.'),
    ...activityFields,
    excerpt: Schema.String.annotate({
      description: "The prompt's first line, at most 80 characters; empty for images only.",
      examples: ['Fix the failing test'],
    }),
    images: Schema.Int.annotate({ description: 'How many images were attached.', examples: [0] }),
  }),
  Schema.Struct({
    type: activityType('keys', 'The owner sent keys from the app, such as an approval.'),
    ...activityFields,
    keys: Schema.Array(
      Schema.Literals(KEYS).annotate({ description: 'One key.', examples: ['enter'] }),
    ).annotate({ description: 'The keys, in order.', examples: [['enter']] }),
  }),
  Schema.Struct({
    type: activityType('typed', 'The owner typed text into a waiting dialog from the app.'),
    ...activityFields,
    excerpt: Schema.String.annotate({
      description: 'The typed text, at most 80 characters.',
      examples: ['Use SQLite instead'],
    }),
  }),
  Schema.Struct({
    type: activityType('answered', "The owner answered an agent's question from the app."),
    ...activityFields,
    excerpt: Schema.String.annotate({
      description:
        'The chosen options, each question\'s joined with ", " and the questions with "; ", at most 80 characters.',
      examples: ['Blue; Cat, Fish'],
    }),
  }),
  Schema.Struct({
    type: activityType(
      'chatted',
      "The owner chose Chat about this for an agent's question from the app; the question stays unanswered.",
    ),
    ...activityFields,
  }),
]).annotate({ identifier: 'ActivityEvent', description: 'One event of the activity timeline.' });

export const Activity = Schema.Struct({
  events: Schema.Array(ActivityEvent).annotate({
    description: 'The newest 100 events of the last 24 hours, newest first.',
    examples: [[]],
  }),
}).annotate({ identifier: 'Activity', description: 'What happened across the agents.' });

export const CloseRequest = Schema.Struct({
  force: optional(Schema.Boolean, {
    description:
      'Removes the worktree also when it has uncommitted or untracked changes, which are lost.',
    examples: [false],
  }),
}).annotate({ identifier: 'CloseRequest', description: 'How to close the agent.' });

export const Planet = Schema.Struct({
  name: Schema.String.annotate({
    description: "The planet's folder name below the repositories root.",
    examples: ['pocket-comms'],
  }),
  open: Schema.Boolean.annotate({
    description: 'Herdr has a workspace for the planet.',
    examples: [true],
  }),
}).annotate({
  identifier: 'Planet',
  description: 'A git repository the owner registered: work can start in it (spec 034).',
});

export const Planets = Schema.Struct({
  planets: Schema.Array(Planet).annotate({
    description: 'The planets open in Herdr first, in workspace order, then the others by name.',
    examples: [[{ name: 'pocket-comms', open: true }]],
  }),
}).annotate({
  identifier: 'Planets',
  description: 'The planets, the registered repositories work can start in.',
});

export const OtherRepositories = Schema.Struct({
  repositories: Schema.Array(Schema.String).annotate({
    description:
      'The git repositories below the repositories root that are not planets, by folder name.',
    examples: [['setup']],
  }),
}).annotate({
  identifier: 'OtherRepositories',
  description:
    'The repositories that could be registered as a planet; reading them reads every folder below the root.',
});

const AUTONOMY_LEVELS = ['manual', 'missions', 'autopilot'] as const;

/** The preflight checks this contract knows, in their fixed order. */
export const KNOWN_PREFLIGHT_CHECKS = [
  'forge',
  'agents-md',
  'ci-workflow',
  'ci-green',
  'verify-command',
  'mission-bot',
  'last-deploy',
] as const;

/** The deploy checks a server of this version computes (spec 036). */
export const KNOWN_DEPLOY_CHECKS = [
  'deploy-recipe',
  'release-settings',
  'deploy-script',
  'deploy-apps',
] as const;

export const PreflightCheck = Schema.Struct({
  // A string, not the known names alone, so a client built before the server added a check still
  // reads the answer (issue #124).
  check: Schema.String.annotate({
    description: `The check, in the fixed order of the list: ${KNOWN_PREFLIGHT_CHECKS.join(', ')}. A later server may add checks; a client shows one it does not know by this name.`,
    examples: ['ci-green'],
  }),
  passed: Schema.Boolean.annotate({ description: 'The check passed.', examples: [true] }),
  reason: Schema.String.annotate({
    description: 'One sentence that says why the check passed or failed.',
    examples: ['The newest finished run on master succeeded.'],
  }),
}).annotate({ identifier: 'PreflightCheck', description: 'One check of preflight.' });

export const Preflight = Schema.Struct({
  result: Schema.Literals(['go', 'no-go']).annotate({
    description: 'go when every check passed.',
    examples: ['go'],
  }),
  checks: Schema.Array(PreflightCheck).annotate({
    description: 'Every check, in their fixed order.',
    examples: [[{ check: 'forge', passed: true, reason: 'Gitea as smotastic.' }]],
  }),
  autonomy: Schema.Struct({
    chosen: Schema.Literals(AUTONOMY_LEVELS).annotate({
      description: 'The level the owner chose: manual, missions or autopilot.',
      examples: ['manual'],
    }),
    effective: Schema.Literals(AUTONOMY_LEVELS).annotate({
      description:
        'The chosen level, lowered to manual on no-go, and autopilot to missions when the deploy checks fail; never stored.',
      examples: ['manual'],
    }),
  }).annotate({
    description: 'How much Mission Control may do on the planet alone.',
    examples: [{ chosen: 'manual', effective: 'manual' }],
  }),
  deploy: optional(
    Schema.Struct({
      deploys: Schema.Boolean.annotate({
        description: 'The planet deploys its merged missions: every deploy check passed.',
        examples: [true],
      }),
      checks: Schema.Array(PreflightCheck).annotate({
        description: `The deploy checks, in their fixed order: ${KNOWN_DEPLOY_CHECKS.join(', ')}. They never change go or no-go.`,
        examples: [
          [{ check: 'release-settings', passed: true, reason: 'AGENTS.md names one release.' }],
        ],
      }),
      apps: optional(
        Schema.Array(
          Schema.Struct({
            app: Schema.String.annotate({
              description: 'An app a release of the planet names.',
              examples: ['pocket-lens'],
            }),
            allowed: Schema.Boolean.annotate({
              description: "Whether the planet's settings allow it to deploy the app.",
              examples: [true],
            }),
          }),
        ),
        {
          description:
            "The apps the planet's releases name, each allowed or not by the owner (spec 037).",
          examples: [[{ app: 'pocket-lens', allowed: true }]],
        },
      ),
    }),
    {
      description: 'Whether the planet deploys its missions, and why (spec 036).',
      examples: [
        {
          deploys: false,
          checks: [
            {
              check: 'release-settings',
              passed: false,
              reason: 'AGENTS.md has no `json mission-control` block.',
            },
          ],
        },
      ],
    },
  ),
  checkedAt: Millis.annotate({
    description: 'When the checks were computed, in epoch milliseconds; reused for 60 seconds.',
    examples: [1_795_600_000_000],
  }),
}).annotate({
  identifier: 'Preflight',
  description:
    "Whether the planet is ready for missions, computed from facts on the planet's forge.",
});

export const ChooseAutonomyRequest = Schema.Struct({
  level: Schema.Literals(AUTONOMY_LEVELS).annotate({
    description: 'The level to choose: manual, missions or autopilot (spec 038).',
    examples: ['missions'],
  }),
}).annotate({
  identifier: 'ChooseAutonomyRequest',
  description: "The planet's chosen autonomy level (spec 035).",
});

export const AllowAppsRequest = Schema.Struct({
  apps: Schema.Array(
    Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]*$/u)).annotate({
      description: 'An app of pocket-cloud, such as pocket-lens.',
      examples: ['pocket-lens'],
    }),
  ).annotate({
    description: "Every app the planet's releases may deploy; the list replaces the old one.",
    examples: [['pocket-lens']],
  }),
}).annotate({
  identifier: 'AllowAppsRequest',
  description: 'The apps a planet may deploy (spec 037).',
});

export const RegisterPlanetRequest = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(/^[^/]{1,200}$/u)).annotate({
    description: 'The folder name of a repository of `GET /other-repositories`.',
    examples: ['setup'],
  }),
}).annotate({ identifier: 'RegisterPlanetRequest', description: 'The repository to register.' });

/** The agents the app can start in a new worktree. */
export const AGENTS_TO_START = ['claude', 'pi'] as const;

export const AgentToStart = Schema.Struct({
  kind: Schema.Literals(AGENTS_TO_START).annotate({
    description: 'The agent to start.',
    examples: ['claude'],
  }),
  model: optional(Schema.String.check(Schema.isMaxLength(200)), {
    description: 'A model of `GET /models` for the kind; none starts on the Settings default.',
    examples: ['sonnet'],
  }),
}).annotate({
  identifier: 'AgentToStart',
  description: 'The agent to start.',
  examples: [{ kind: 'claude' }],
});

export const CreateTaskRequest = Schema.Struct({
  planet: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)).annotate({
    description: 'The name of a planet of `GET /planets`.',
    examples: ['pocket-comms'],
  }),
  task: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20_000)).annotate({
    description:
      "The task; it is sent trimmed. Its first line is the workspace label, the whole text the agent's first prompt.",
    examples: ['Add a dark mode toggle to the settings'],
  }),
  branch: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)).annotate({
    description: 'The new branch, `<type>/<kebab-description>`; it must not exist yet.',
    examples: ['feat/dark-mode-toggle'],
  }),
  agent: optional(AgentToStart, {
    description: 'The agent to start in the new worktree; none starts no agent.',
    examples: [{ kind: 'claude' }],
  }),
  imageIds: optional(Schema.Array(ImageId).check(Schema.isMaxLength(5)), {
    description: "Up to five uploaded images for the agent's first prompt; they need an agent.",
    examples: [['k5w3x7q2m4n6p3r2s4t6v5x2z4']],
  }),
}).annotate({
  identifier: 'CreateTaskRequest',
  description: 'A new task: a worktree on a new branch, optionally with an agent in it.',
});

export const TaskAgent = Schema.Struct({
  ref: AgentParam,
  started: Schema.Boolean.annotate({
    description: 'The agent started.',
    examples: [true],
  }),
  prompted: Schema.Boolean.annotate({
    description: 'The agent got the task as its first prompt.',
    examples: [true],
  }),
  note: optional(Schema.String, {
    description: 'What did not happen, and why.',
    examples: ['The agent waits for an answer, so the task was not sent.'],
  }),
}).annotate({ identifier: 'TaskAgent', description: 'The agent started for a task.' });

export const TaskCreated = Schema.Struct({
  workspace: Schema.String.annotate({
    description: "The new worktree's Herdr workspace.",
    examples: ['wK'],
  }),
  branch: Schema.String.annotate({
    description: 'The branch of the new worktree.',
    examples: ['feat/dark-mode-toggle'],
  }),
  path: Schema.String.annotate({
    description: "The new worktree's folder.",
    examples: ['/Users/me/.herdr/worktrees/pocket-comms/feat-dark-mode-toggle'],
  }),
  agent: optional(TaskAgent, {
    description: 'The agent, when one was asked for.',
    examples: [{ ref: 'feat-dark-mode-toggle', started: true, prompted: true }],
  }),
}).annotate({ identifier: 'TaskCreated', description: 'The new worktree, and its agent.' });

export const PlanetParam = Schema.String.check(Schema.isPattern(/^[^/]{1,200}$/u)).annotate({
  description: "The planet's folder name below the repositories root.",
  examples: ['pocket-comms'],
});

export const IssueNumberParam = Schema.String.check(
  Schema.isPattern(/^[1-9][0-9]{0,8}$/u),
).annotate({ description: "The issue's number in its repository.", examples: ['8'] });

const LANE_VALUES = ['hop', 'full-flight'] as const;

const MissionLane = Schema.Literals(LANE_VALUES).annotate({
  description: 'The lane: hop, or full flight with a grilling first.',
  examples: ['hop'],
});

export const SendOnMissionRequest = Schema.Struct({
  lane: MissionLane,
  model: optional(Schema.String.check(Schema.isMaxLength(200)), {
    description:
      "A model of `GET /models` for missions (spec 072); none or empty starts on the missions default when the mission's turn comes.",
    examples: ['opus'],
  }),
}).annotate({
  identifier: 'SendOnMissionRequest',
  description: 'The lane the mission takes (spec 035) and its model (spec 072).',
});

export const ChangeMissionModelRequest = Schema.Struct({
  model: Schema.String.check(Schema.isMaxLength(200)).annotate({
    description: 'A model of `GET /models` for missions; empty is Default.',
    examples: ['haiku'],
  }),
}).annotate({
  identifier: 'ChangeMissionModelRequest',
  description: "The model a queued mission's agent starts on (spec 072).",
});

export const MissionParam = Schema.String.check(Schema.isPattern(/^[0-9a-f-]{36}$/u)).annotate({
  description: "The mission's id.",
  examples: ['3f2a1c9e-8b7d-4e6f-9a0b-1c2d3e4f5a6b'],
});

export const ReorderMissionsRequest = Schema.Struct({
  missions: Schema.Array(MissionParam).annotate({
    description: 'The ids of every queued mission, the one to start next first.',
    examples: [['3f2a1c9e-8b7d-4e6f-9a0b-1c2d3e4f5a6b', '0b9f4c2e-5d2a-4c1e-9a52-3f7c1f0d1e6a']],
  }),
}).annotate({
  identifier: 'ReorderMissionsRequest',
  description: 'The order of the mission queue.',
});

const MissionStateSchema = Schema.Literals([
  'queued',
  'working',
  'waiting',
  'pull-request',
  'lost',
  'merged',
  'failed',
  'aborted',
  'held',
  'releasing',
  'deploying',
  'deployed',
  'rolled-back',
  'not-deployed',
  'nothing-to-release',
  'awaiting-deploy',
  'deploy-lost',
  'down',
  'released',
]).annotate({
  description:
    'queued; running as working, waiting (on the owner), pull-request, lost (its agent gone), releasing (its tags and release runs) or deploying; finished as merged (before deploys existed), failed, aborted, held (its planet was not ready when its turn came), deployed, rolled-back, not-deployed (its planet does not deploy; the reason says why), nothing-to-release or awaiting-deploy (a migration or breaking change waits for the owner’s Deploy), deploy-lost (its deploy ended without a result; spec 037) or down (its rollback failed too; spec 037), or released (a release Mission Control did not cut holds its merge; spec 046).',
  examples: ['working'],
});

export const Mission = Schema.Struct({
  id: MissionParam,
  planet: Schema.String.annotate({ description: 'The planet.', examples: ['pocket-home'] }),
  issue: Schema.Struct({
    number: Schema.Int.annotate({ description: "The issue's number.", examples: [7] }),
    title: Schema.String.annotate({
      description: "The issue's title.",
      examples: ['Fix the header'],
    }),
    url: Schema.String.annotate({
      description: "The issue's page on its forge.",
      examples: ['http://localhost:3000/smotastic/pocket-home/issues/7'],
    }),
  }).annotate({
    description: 'The issue the mission carries out.',
    examples: [{ number: 7, title: 'Fix the header', url: 'http://localhost:3000/o/r/issues/7' }],
  }),
  lane: MissionLane,
  state: MissionStateSchema,
  sentAt: Millis.annotate({ description: 'When it was sent, in epoch milliseconds.' }),
  startedAt: optional(Millis, {
    description: 'When it started, in epoch milliseconds.',
    examples: [1_795_600_000_000],
  }),
  finishedAt: optional(Millis, {
    description: 'When it finished, in epoch milliseconds.',
    examples: [1_795_600_000_000],
  }),
  agent: optional(Schema.String, {
    description: "Its agent's name, while it has one.",
    examples: ['fix-7-fix-the-header'],
  }),
  pullRequest: optional(
    Schema.Struct({
      number: Schema.Int.annotate({ description: "The pull request's number.", examples: [12] }),
      url: Schema.String.annotate({
        description: "The pull request's page on its forge.",
        examples: ['http://localhost:3000/smotastic/pocket-home/pulls/12'],
      }),
    }),
    {
      description: 'The pull request its agent attached.',
      examples: [{ number: 12, url: 'http://localhost:3000/o/r/pulls/12' }],
    },
  ),
  outcome: optional(Schema.String, {
    description: 'What its agent reported at the end, one paragraph.',
    examples: ['Fixed the header overlap and merged #12.'],
  }),
  reason: optional(Schema.String, {
    description: 'Why it is held, failed, aborted or lost.',
    examples: ['The owner aborted it.'],
  }),
  versions: optional(Schema.Array(Schema.String), {
    description: 'The release tags it shipped (spec 036).',
    examples: [['pocket-galaxy-v0.19.0']],
  }),
  releases: optional(
    Schema.Array(
      Schema.Struct({
        tag: Schema.String.annotate({
          description: 'The release tag.',
          examples: ['pocket-galaxy-v0.19.0'],
        }),
        outcome: Schema.Literals([
          'deployed',
          'released',
          'not-started',
          'rolled-back',
          'down',
          'deploy-lost',
          'failed',
        ]).annotate({
          description:
            'How it ended: deployed, released (it has no app to deploy), not-started (an earlier release or deploy failed), or the failure: rolled-back, down, deploy-lost or failed.',
          examples: ['deployed'],
        }),
      }),
    ),
    {
      description:
        'How each release it shipped ended (issue 144); a deploy before a failed one stays deployed.',
      examples: [
        [
          { tag: 'pocket-galaxy-v0.19.0', outcome: 'deployed' },
          { tag: 'pocket-galaxy-web-v0.4.0', outcome: 'rolled-back' },
        ],
      ],
    },
  ),
  output: optional(Schema.String, {
    description: "The deploy script's output of a failed deploy.",
    examples: ['health check failed: 503'],
  }),
  fixIssue: optional(Schema.Int, {
    description:
      'The issue a failed release or deploy opened; the planet is paused until it is closed.',
    examples: [42],
  }),
  ciRun: optional(Schema.String, {
    description:
      'The failed master CI run it waits for the Deploy after (spec 040); re-run or fix it, then Deploy.',
    examples: ['http://localhost:3000/smotastic/pocket-comms/actions/runs/1689'],
  }),
  deployWith: optional(Schema.String, {
    description: 'The id of the waiting mission whose Deploy this one ships with.',
    examples: ['0b9f4c2e-5d2a-4c1e-9a52-3f7c1f0d1e6a'],
  }),
  isNew: optional(Schema.Boolean, {
    description: 'In the log: finished since the owner last opened it.',
    examples: [true],
  }),
  autopilot: optional(Schema.Boolean, {
    description: 'Whether Autopilot sent it (spec 038).',
    examples: [true],
  }),
  model: optional(Schema.String, {
    description:
      'The model its agent starts on, or started on (spec 072); a queued mission without one starts on the missions default when its turn comes.',
    examples: ['opus'],
  }),
  pausing: optional(Schema.Boolean, {
    description:
      'In the log: true only for the deploy failure that pauses its planet now, its latest deploy, failed, not resumed, and its fix issue still open (issue 162).',
    examples: [true],
  }),
}).annotate({ identifier: 'Mission', description: 'One issue an agent carries out on its own.' });

export const Missions = Schema.Struct({
  running: optional(Mission, {
    description: 'The running mission, if any.',
    examples: [
      {
        id: '3f2a1c9e-8b7d-4e6f-9a0b-1c2d3e4f5a6b',
        planet: 'pocket-home',
        issue: { number: 7, title: 'Fix the header', url: 'http://localhost:3000/o/r/issues/7' },
        lane: 'hop',
        state: 'working',
        sentAt: 1_795_600_000_000,
      },
    ],
  }),
  queue: Schema.Array(Mission).annotate({
    description: 'The mission queue, the mission to start next first.',
    examples: [[]],
  }),
  log: Schema.Array(Mission).annotate({
    description: 'The mission log: finished missions of the last 90 days, newest first.',
    examples: [[]],
  }),
  newCount: Schema.Int.annotate({
    description: 'How many finished missions are new since the owner last opened the log.',
    examples: [0],
  }),
}).annotate({
  identifier: 'Missions',
  description: 'Mission Control: the running mission, the mission queue and the mission log.',
});

export const MissionOutcomeRequest = Schema.Struct({
  result: Schema.Literals(['done', 'failed']).annotate({
    description: 'done right before the merge call; failed when the agent cannot go on.',
    examples: ['done'],
  }),
  outcome: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4_000)).annotate({
    description: 'One paragraph for the mission log.',
    examples: ['Fixed the header overlap and merged #12.'],
  }),
}).annotate({
  identifier: 'MissionOutcomeRequest',
  description: "What a mission's agent reports at its end.",
});

export const IssueWork = Schema.Struct({
  branch: Schema.String.annotate({
    description: "The worktree's branch, `<type>/<number>-<description>`.",
    examples: ['feat/8-per-planet-gitea-issue-list'],
  }),
  agents: Schema.Array(
    Schema.Struct({ ref: AgentParam, status: AgentStatus }).annotate({
      identifier: 'IssueAgent',
      description: 'A live agent in the worktree.',
    }),
  ).annotate({
    description: 'The live agents in the worktree; none is running when empty.',
    examples: [[]],
  }),
  recovery: optional(Schema.Literals(['resume', 'start-agent', 'send-issue-task']), {
    description:
      'What the worktree offers to recover: `resume` an agent whose task was not delivered, `start-agent` in a worktree without one, or `send-issue-task` to an agent without a kept task start. None while a start runs.',
    examples: ['resume'],
  }),
}).annotate({ identifier: 'IssueWork', description: "A worktree on the issue's branch." });

export const Issue = Schema.Struct({
  number: Schema.Int.annotate({ description: "The issue's number.", examples: [8] }),
  title: Schema.String.annotate({
    description: "The issue's title.",
    examples: ['feat: per-planet Gitea issue list'],
  }),
  labels: Schema.Array(Schema.String).annotate({
    description: 'The label names.',
    examples: [['enhancement']],
  }),
  updatedAt: Millis.annotate({
    description: 'When the issue last changed, in epoch milliseconds.',
  }),
  url: Schema.String.annotate({
    description: "The issue's page on its forge.",
    examples: ['http://localhost:3000/smotastic/pocket-comms/issues/8'],
  }),
  branch: Schema.String.annotate({
    description: 'The branch the issue suggests for a new worktree.',
    examples: ['feat/8-per-planet-gitea-issue-list'],
  }),
  work: Schema.Array(IssueWork).annotate({
    description: "The planet's worktrees on a branch of this issue.",
    examples: [[]],
  }),
  inProgress: Schema.Boolean.annotate({
    description:
      'The issue has the `status/in-progress` label or a worktree on one of its branches.',
    examples: [false],
  }),
}).annotate({ identifier: 'Issue', description: 'An open issue of the planet.' });

const ForgeName = Schema.Literals(['gitea', 'github', 'gitlab']).annotate({
  description: "The forge of the planet's `origin`: Gitea, GitHub or GitLab (spec 067).",
  examples: ['gitea'],
});

export const IssueList = Schema.Union([
  Schema.Struct({
    _tag: Schema.tag('Listed').annotate({
      description:
        "The planet is on a forge Pocket Comms reaches, and the forge's CLI can read it.",
      examples: ['Listed'],
    }),
    repository: Schema.Struct({
      forge: ForgeName,
      owner: Schema.String.annotate({
        description: "The repository's owner.",
        examples: ['smotastic'],
      }),
      name: Schema.String.annotate({
        description: "The repository's name.",
        examples: ['pocket-comms'],
      }),
      url: Schema.String.annotate({
        description: "The repository's page on its forge.",
        examples: ['http://localhost:3000/smotastic/pocket-comms'],
      }),
    }).annotate({
      identifier: 'IssueRepository',
      description: "The planet's repository on its forge.",
      examples: [
        {
          forge: 'gitea',
          owner: 'smotastic',
          name: 'pocket-comms',
          url: 'http://localhost:3000/smotastic/pocket-comms',
        },
      ],
    }),
    issues: Schema.Array(Issue).annotate({
      description: 'The open issues, the most recently updated first, up to 500.',
      examples: [[]],
    }),
  }),
  Schema.Struct({
    _tag: Schema.tag('NoForge').annotate({
      description: "The planet's `origin` is on no forge Pocket Comms can reach (spec 067).",
      examples: ['NoForge'],
    }),
    reason: Schema.optional(Schema.String).annotate({
      description: 'Why, with the command that fixes it, such as the login of the forge CLI.',
      examples: [
        'github.com is GitHub, but gh is not installed on this machine. Install it: brew install gh',
      ],
    }),
  }),
  Schema.Struct({
    _tag: Schema.tag('ForgeNotReachable').annotate({
      description: "The forge's CLI cannot reach the planet's forge, such as without a login.",
      examples: ['ForgeNotReachable'],
    }),
    reason: Schema.optional(Schema.String).annotate({
      description: 'Why the forge cannot be reached.',
      examples: ['tea has no login for localhost.'],
    }),
  }),
]).annotate({
  identifier: 'IssueList',
  description: "The planet's open issues, or why it has none to show.",
});

export const ImplementIssueRequest = Schema.Struct({
  branch: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)).annotate({
    description: 'The new branch, `<type>/<kebab-description>`; it must not exist yet.',
    examples: ['feat/8-per-planet-gitea-issue-list'],
  }),
  additionalInformation: optional(Schema.String.check(Schema.isMaxLength(4_000)), {
    description:
      "Added to the agent's first prompt under `## Additional information`, for this launch only; it is sent trimmed, and blank text counts as none.",
    examples: ['Start with the domain tests.'],
  }),
  model: optional(Schema.String.check(Schema.isMaxLength(200)), {
    description: 'A model of `GET /models` for Claude; none starts on the Settings default.',
    examples: ['sonnet'],
  }),
}).annotate({
  identifier: 'ImplementIssueRequest',
  description: 'Implement the issue with Claude in a new worktree on this branch.',
});

export const TaskStartView = Schema.Struct({
  source: Schema.Literals(['kept', 'issue']).annotate({
    description:
      "`kept` for a task start the server kept, `issue` for the issue's task built from its forge now.",
    examples: ['kept'],
  }),
  delivery: Schema.Literals(['pending', 'not-started', 'not-sent', 'uncertain']).annotate({
    description:
      'Where the first prompt is: the server is still starting the agent, the agent did not start, the agent did not get it, or it may have arrived.',
    examples: ['not-sent'],
  }),
  reason: optional(Schema.String, {
    description: 'Why the prompt was not delivered.',
    examples: ['The agent waits for an answer, so the task was not sent.'],
  }),
  prompt: Schema.String.annotate({
    description: 'The first prompt as it would be sent.',
    examples: ['Fix the login\n\nIssue #12: …'],
  }),
  branch: Schema.String.annotate({
    description: "The worktree's branch.",
    examples: ['fix/12-login'],
  }),
  issue: optional(Schema.Int, {
    description: 'The issue the task implements.',
    examples: [12],
  }),
  agent: Schema.Struct({
    status: AgentStatus,
    ready: Schema.Boolean.annotate({
      description: 'Herdr reports the agent ready for input.',
      examples: [true],
    }),
  }).annotate({
    description:
      'The agent as Herdr reports it now; Send is offered only while it is idle and ready.',
    examples: [{ status: 'idle', ready: true }],
  }),
}).annotate({
  identifier: 'TaskStartView',
  description: "A task start whose first prompt the agent did not get, or the issue's task.",
});

export const TaskStartResult = Schema.Struct({
  start: optional(TaskStartView, {
    description: 'None when the agent has nothing to recover.',
    examples: [
      {
        source: 'kept',
        delivery: 'not-sent',
        reason: 'The agent waits for an answer, so the task was not sent.',
        prompt: 'Fix the login',
        branch: 'fix/12-login',
        issue: 12,
        agent: { status: 'blocked', ready: false },
      },
    ],
  }),
}).annotate({ identifier: 'TaskStartResult', description: "The agent's task start." });

export const SendTaskStartRequest = Schema.Struct({
  prompt: Schema.String.check(Schema.isMaxLength(20_000)).annotate({
    description: 'The prompt as the owner edited it; it is sent trimmed and must not be blank.',
    examples: ['Fix the login\n\nIssue #12: …'],
  }),
  anyway: optional(Schema.Boolean, {
    description: 'The owner saw that the prompt may have arrived and sends it anyway.',
    examples: [false],
  }),
  fromIssue: optional(Schema.Boolean, {
    description: "Send the issue's task when the worktree has no kept task start.",
    examples: [false],
  }),
}).annotate({
  identifier: 'SendTaskStartRequest',
  description: "Send a task start's prompt to its agent.",
});

export const TaskStartSent = Schema.Struct({
  delivery: Schema.Literals(['delivered', 'not-sent', 'uncertain']).annotate({
    description: 'Where the prompt is now: Herdr took it, refused it, or did not answer.',
    examples: ['delivered'],
  }),
  reason: optional(Schema.String, {
    description: 'Why it was not delivered.',
    examples: ['The task was not sent: agent w6D:p1 is not ready'],
  }),
}).annotate({ identifier: 'TaskStartSent', description: 'Where the sent prompt is.' });

export const StartAgentInWorktreeRequest = Schema.Struct({
  branch: Schema.String.check(Schema.isMaxLength(80)).annotate({
    description: "The branch of the issue's existing linked worktree.",
    examples: ['fix/12-login'],
  }),
  agent: Schema.Literals(AGENTS_TO_START).annotate({
    description: 'The agent to start.',
    examples: ['pi'],
  }),
  model: optional(Schema.String.check(Schema.isMaxLength(200)), {
    description: 'A model of `GET /models` for the agent; none starts on the Settings default.',
    examples: ['openai/gpt-6-luna'],
  }),
}).annotate({
  identifier: 'StartAgentInWorktreeRequest',
  description: "Start an agent in an issue's existing worktree.",
});

export const IssueTaskCreated = Schema.Struct({
  ...TaskCreated.fields,
  markNote: optional(Schema.String, {
    description: 'Why the issue was not marked in progress, when it was not.',
    examples: ['#8 was not marked in progress: the forge refused the request (403).'],
  }),
}).annotate({
  identifier: 'IssueTaskCreated',
  description: 'The new worktree and its agent, and whether the issue was marked in progress.',
});

// ── The brainstorm (spec 013) ─────────────────────────────────────────────────────────

export const ProposalParam = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9-]{1,64}$/u),
).annotate({
  description: "A proposal's id.",
  examples: ['2f1c9a7e-4b7d-4c3a-9a51-6f0e8d2b1c44'],
});

const entryId = Schema.String.annotate({
  description: 'The id of the entry.',
  examples: ['2f1c9a7e-4b7d-4c3a-9a51-6f0e8d2b1c44'],
});
const entryAt = Millis.annotate({
  description: 'When the entry was added, in epoch milliseconds.',
});

const ProposedIssueFields = {
  planet: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)).annotate({
    description: 'The planet the issue is for, by name.',
    examples: ['pocket-home'],
  }),
  title: Schema.String.check(Schema.isMaxLength(255)).annotate({
    description: "The issue's title; it must not be blank.",
    examples: ['Dark mode toggle'],
  }),
  body: Schema.String.check(Schema.isMaxLength(20_000)).annotate({
    description: "The issue's body in Markdown.",
    examples: ['A toggle in the settings that switches the app to dark colours.'],
  }),
};

const EditFields = {
  title: Schema.String.check(Schema.isMaxLength(255)).annotate({
    description: "The issue's whole new title; it must not be blank.",
    examples: ['Orchestrator mode from the brainstorm'],
  }),
  body: Schema.String.check(Schema.isMaxLength(20_000)).annotate({
    description: "The issue's whole new body in Markdown.",
    examples: ['Control the agents from the brainstorm.'],
  }),
};

const brainstormImageIds = Schema.Array(ImageId)
  .check(Schema.isMaxLength(5))
  .annotate({
    description: 'Brainstorm images by image id, at most five.',
    examples: [['k5w3x7q2m4n6p3r2s4t6v5x2z4']],
  });

const ImageFields = {
  images: brainstormImageIds.annotate({
    description:
      'The brainstorm images that go with the proposal: the ones Pi named while it is open, the owner’s choice once decided.',
  }),
  attached: Schema.Array(
    Schema.Struct({
      image: ImageId,
      url: Schema.String.annotate({
        description:
          "The image's attachment on the forge, or its link to this server on a forge without uploads.",
        examples: ['http://localhost:3000/attachments/1c7f5b2e-3d4a-4f9b-8e6c-0a2b4c6d8e0f'],
      }),
    }),
  ).annotate({
    description: 'The chosen images that are already attachments of the issue on its forge.',
    examples: [[]],
  }),
};

const choice = optional(brainstormImageIds, {
  description:
    'The brainstorm images to attach to the issue, by image id; none when left out. A Create on a proposal whose issue exists attaches its missing images instead.',
  examples: [['k5w3x7q2m4n6p3r2s4t6v5x2z4']],
});

export const ProposedIssue = Schema.Struct(ProposedIssueFields).annotate({
  identifier: 'ProposedIssue',
  description: 'An issue as the owner edited it: exactly what is created.',
  examples: [{ planet: 'pocket-home', title: 'Dark mode toggle', body: 'A toggle in settings.' }],
});

export const ProposalState = Schema.Union([
  Schema.Struct({
    _tag: Schema.tag('open').annotate({
      description: 'The owner has not decided yet.',
      examples: ['open'],
    }),
  }),
  Schema.Struct({
    _tag: Schema.tag('created').annotate({
      description: 'The owner created the issue.',
      examples: ['created'],
    }),
    number: Schema.Int.annotate({ description: "The new issue's number.", examples: [12] }),
    url: Schema.String.annotate({
      description: "The new issue's page on its forge.",
      examples: ['http://localhost:3000/smotastic/pocket-home/issues/12'],
    }),
  }),
  Schema.Struct({
    _tag: Schema.tag('discarded').annotate({
      description: 'The owner discarded the proposal.',
      examples: ['discarded'],
    }),
  }),
  Schema.Struct({
    _tag: Schema.tag('attaching').annotate({
      description:
        'The owner created the issue, and its images are not all attached yet: retry them or finish without them.',
      examples: ['attaching'],
    }),
    number: Schema.Int.annotate({ description: "The new issue's number.", examples: [12] }),
    url: Schema.String.annotate({
      description: "The new issue's page on its forge.",
      examples: ['http://localhost:3000/smotastic/pocket-home/issues/12'],
    }),
  }),
]).annotate({
  identifier: 'ProposalState',
  description: 'Whether the proposal was decided.',
  examples: [{ _tag: 'open' }],
});

export const EditState = Schema.Union([
  Schema.Struct({
    _tag: Schema.tag('open').annotate({
      description: 'The owner has not decided yet.',
      examples: ['open'],
    }),
  }),
  Schema.Struct({
    _tag: Schema.tag('updated').annotate({
      description: "The owner applied the edit and the forge saved the issue's new title and body.",
      examples: ['updated'],
    }),
    url: Schema.String.annotate({
      description: "The issue's page on its forge.",
      examples: ['http://localhost:3000/smotastic/pocket-comms/issues/11'],
    }),
  }),
  Schema.Struct({
    _tag: Schema.tag('discarded').annotate({
      description: 'The owner discarded the edit.',
      examples: ['discarded'],
    }),
  }),
]).annotate({
  identifier: 'EditState',
  description: 'Whether the edit was decided.',
  examples: [{ _tag: 'open' }],
});

/** A proposal of Pi: a new issue or an edit of one, as it stands. */
const ProposalLaneFields = {
  suggestedLane: optional(
    Schema.Struct({
      lane: Schema.Literals(['none', 'hop', 'full-flight']).annotate({
        description: 'none to only file the issue, or the lane of a mission.',
        examples: ['hop'],
      }),
      reason: Schema.String.annotate({
        description: 'One line: why Pi suggests it.',
        examples: ['A small fix of the header; no grilling needed.'],
      }),
    }),
    {
      description: 'The lane Pi suggests (spec 035); the owner may choose another.',
      examples: [{ lane: 'hop', reason: 'A small fix of the header; no grilling needed.' }],
    },
  ),
  mission: optional(Schema.String, {
    description:
      'After the decision: whether the issue was sent on a mission, and why not when it was not.',
    examples: ['Sent on a mission (hop).'],
  }),
};

export const BrainstormProposal = Schema.Union([
  Schema.Struct({
    type: Schema.tag('proposal').annotate({
      description: 'An issue Pi proposes.',
      examples: ['proposal'],
    }),
    kind: Schema.tag('issue').annotate({
      description: 'A new issue.',
      examples: ['issue'],
    }),
    id: entryId,
    at: entryAt,
    ...ProposedIssueFields,
    ...ImageFields,
    state: ProposalState,
    ...ProposalLaneFields,
  }),
  Schema.Struct({
    type: Schema.tag('proposal').annotate({
      description: 'An edit Pi proposes.',
      examples: ['proposal'],
    }),
    kind: Schema.tag('edit').annotate({
      description: 'A new title and body for an existing issue.',
      examples: ['edit'],
    }),
    id: entryId,
    at: entryAt,
    planet: ProposedIssueFields.planet,
    number: Schema.Int.annotate({ description: "The issue's number.", examples: [11] }),
    url: Schema.String.annotate({
      description: "The issue's page on its forge.",
      examples: ['http://localhost:3000/smotastic/pocket-comms/issues/11'],
    }),
    ...EditFields,
    base: Schema.Struct({
      title: Schema.String.annotate({
        description: "The issue's title as Pi read it.",
        examples: ['Orchestrator mode'],
      }),
      body: Schema.String.annotate({
        description: "The issue's body as Pi read it.",
        examples: ['An orchestrator agent.'],
      }),
    }).annotate({
      description:
        "The issue's title and body as Pi read them; the edit applies only while they are unchanged.",
      examples: [{ title: 'Orchestrator mode', body: 'An orchestrator agent.' }],
    }),
    ...ImageFields,
    state: EditState,
    ...ProposalLaneFields,
  }),
]).annotate({ identifier: 'BrainstormProposal', description: 'A proposal of Pi, as it stands.' });

/**
 * The brainstorm's own entries (spec 026), among the agent package's shared ones: what the
 * owner wrote, a record of a proposal, and the start of a new brainstorm.
 */
export const BrainstormEntry = Schema.Union([
  Schema.Struct({
    kind: Schema.tag('said').annotate({ description: "The owner's message.", examples: ['said'] }),
    id: entryId,
    at: entryAt,
    text: Schema.String.annotate({
      description: "The owner's message.",
      examples: ['Idea: dark mode for pocket-home'],
    }),
    images: Schema.Array(ImageId).annotate({
      description: 'The images the message attached, by image id, in order.',
      examples: [[]],
    }),
  }),
  Schema.Struct({
    kind: Schema.tag('proposal').annotate({
      description:
        'A proposal as Pi made it or as a decision changed it; the latest record of an id counts and shows in the place of its first.',
      examples: ['proposal'],
    }),
    proposal: BrainstormProposal,
  }),
  Schema.Struct({
    kind: Schema.tag('brainstormStarted').annotate({
      description: 'A new brainstorm starts here; drop everything before it.',
      examples: ['brainstormStarted'],
    }),
  }),
]).annotate({
  identifier: 'BrainstormEntry',
  description: "One of the brainstorm's own entries.",
});

export const BrainstormState = Schema.Union([
  Schema.Struct({
    _tag: Schema.tag('Ready').annotate({
      description: 'The brainstorm works.',
      examples: ['Ready'],
    }),
    answering: Schema.Boolean.annotate({
      description: 'Pi is answering; the brainstorm takes no message or decision until it is done.',
      examples: [false],
    }),
    seesImages: Schema.Boolean.annotate({
      description: 'The model takes images; otherwise Pi only learns that images were attached.',
      examples: [true],
    }),
    images: Schema.Array(
      Schema.Struct({
        id: ImageId,
        number: Schema.Int.annotate({
          description: "The image's number in the brainstorm, from 1 in the order it was sent.",
          examples: [1],
        }),
        available: Schema.Boolean.annotate({
          description: 'The app still keeps the image, so it can go to the forge.',
          examples: [true],
        }),
      }),
    ).annotate({ description: 'The images of the brainstorm, by number.', examples: [[]] }),
    voice: Schema.Boolean.annotate({
      description: 'The server can transcribe voice messages, so the composer offers recording.',
      examples: [true],
    }),
  }),
  Schema.Struct({
    _tag: Schema.tag('NotSetUp').annotate({
      description: 'The server has no model for the brainstorm.',
      examples: ['NotSetUp'],
    }),
    reason: Schema.String.annotate({
      description: 'Which setting is missing.',
      examples: ['Set COMMS_BRAINSTORM_PROVIDER and COMMS_BRAINSTORM_MODEL.'],
    }),
  }),
]).annotate({
  identifier: 'BrainstormState',
  description: 'The brainstorm, or why it is not set up.',
});

/** One event of the brainstorm's stream: a numbered entry, text Pi writes, or its draft. */
export const BrainstormEvent = chatStreamEvent(BrainstormEntry).annotate({
  identifier: 'BrainstormEvent',
  description: 'One event of the brainstorm.',
});

/** A stored entry of the brainstorm with its number, as the events stream replays it (spec 057). */
export const BrainstormStoredEntry = Schema.Struct({
  sequence: Schema.Int.annotate({
    description: "The entry's number in the brainstorm, from 1.",
    examples: [4],
  }),
  // As JSON text, as the events stream carries it: the shared entries are documented only there.
  entry: Schema.fromJsonString(Schema.Union([ChatEntry, BrainstormEntry])).pipe(
    Schema.annotateEncoded({
      description:
        "The entry as JSON, one of the package's shared entries or one of the brainstorm's own, as in the events stream.",
      examples: ['{"kind":"turnEnded"}'],
    }),
  ),
}).annotate({
  identifier: 'BrainstormStoredEntry',
  description: 'A stored entry of the brainstorm with its number.',
});

export const BrainstormEntries = Schema.Struct({
  entries: Schema.Array(BrainstormStoredEntry).pipe(
    Schema.annotateEncoded({
      description: 'The stored entries after the number asked for, oldest first.',
      examples: [[{ sequence: 4, entry: '{"kind":"turnEnded"}' }]],
    }),
  ),
}).annotate({
  identifier: 'BrainstormEntries',
  description: "The brainstorm's stored entries after a number.",
});

export const BrainstormMessageRequest = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(20_000)).annotate({
    description: 'The message; it is sent trimmed and must not be blank unless it attaches images.',
    examples: ['Idea: dark mode for pocket-home'],
  }),
  imageIds: optional(Schema.Array(ImageId).check(Schema.isMaxLength(5)), {
    description: 'Up to five uploaded images; Pi gets them with the message.',
    examples: [['k5w3x7q2m4n6p3r2s4t6v5x2z4']],
  }),
}).annotate({ identifier: 'BrainstormMessageRequest', description: 'A message for Pi.' });

export const ProposalDecisionRequest = Schema.Union([
  Schema.Struct({
    _tag: Schema.tag('Create').annotate({
      description: 'Create the issue as shown.',
      examples: ['Create'],
    }),
    issue: ProposedIssue,
    images: choice,
    lane: optional(Schema.Literals(['hop', 'full-flight']), {
      description:
        'Sends the issue on a mission in this lane once it is created or updated (spec 035).',
      examples: ['hop'],
    }),
  }),
  Schema.Struct({
    _tag: Schema.tag('Discard').annotate({
      description: 'Create nothing.',
      examples: ['Discard'],
    }),
  }),
  Schema.Struct({
    _tag: Schema.tag('Apply').annotate({
      description: 'Set the issue to exactly this title and body.',
      examples: ['Apply'],
    }),
    ...EditFields,
    images: choice,
    lane: optional(Schema.Literals(['hop', 'full-flight']), {
      description:
        'Sends the issue on a mission in this lane once it is created or updated (spec 035).',
      examples: ['hop'],
    }),
  }),
  Schema.Struct({
    _tag: Schema.tag('FinishWithout').annotate({
      description:
        'Finish a created issue with the images attached so far and leave out the others.',
      examples: ['FinishWithout'],
    }),
  }),
]).annotate({
  identifier: 'ProposalDecisionRequest',
  description: "The owner's decision on a proposal.",
});

/**
 * The owner's access (ADR 0029): the allowed Tailscale login that `tailscale serve` adds as
 * `Tailscale-User-Login`, or on the machine itself a login cookie or the local access token
 * (`Authorization: Bearer`). The server checks every route, also outside this API.
 */
export class OwnerAccess extends HttpApiMiddleware.Service<OwnerAccess>()(
  'comms/contract/OwnerAccess',
  { error: Problems.Forbidden },
) {}

/**
 * A server-sent event stream whose events are all named `name` and carry `data` as JSON. The
 * stream items are `{ event, data }`.
 */
const eventStream = <S extends Schema.Top>(name: string, data: S, example: string) =>
  HttpApiSchema.StreamSse({
    events: Schema.Struct({
      event: Schema.Literal(name).annotate({ description: 'The event name.', examples: [name] }),
      data: Schema.fromJsonString(data).pipe(
        Schema.annotateEncoded({ description: 'The event as JSON.', examples: [example] }),
      ),
    }),
  });

const agent = { agent: AgentParam };
const problems = [Problems.NotFound, Problems.ServiceUnavailable];

const group = HttpApiGroup.make('agents')
  .add(
    HttpApiEndpoint.get('overview', '/agents', {
      success: Overview,
      error: Problems.ServiceUnavailable,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'List the agents',
        description: 'Every live agent: Needs you first, then the rest by repository.',
      }),
    ),
    HttpApiEndpoint.get('overviewEvents', '/events', {
      success: eventStream(
        'overview',
        OverviewState,
        '{"_tag":"Unavailable","multiplexer":"herdr","reason":"Herdr is not running."}',
      ),
      error: Problems.ServiceUnavailable,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Follow the overview',
        description:
          'Server-sent events: the overview at once and after every change, or why Herdr cannot be reached.',
      }),
    ),
    HttpApiEndpoint.get('agent', '/agents/:agent', {
      params: agent,
      success: Agent,
      error: problems,
    }).annotateMerge(
      OpenApi.annotations({ summary: 'Get an agent', description: 'Returns one live agent.' }),
    ),
    HttpApiEndpoint.get('conversation', '/agents/:agent/conversation', {
      params: agent,
      success: Conversation,
      error: problems,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Read the conversation',
        description:
          "The latest entries of a Claude or Pi agent's session. Other agents have none (404).",
      }),
    ),
    HttpApiEndpoint.get('agentEvents', '/agents/:agent/events', {
      params: agent,
      success: eventStream(
        'agent',
        AgentEvent,
        '{"type":"entries","reset":true,"entries":[],"currentStep":"Thinking…"}',
      ),
      error: problems,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Follow a conversation',
        description:
          'Server-sent events: the agent after each change, and its session entries, starting with a reset.',
      }),
    ),
    HttpApiEndpoint.get('subagent', '/agents/:agent/subagents/:subagent', {
      params: { ...agent, subagent: SubagentParam },
      success: Subagent,
      error: problems,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Read a subagent's conversation",
        description:
          "A subagent of a Claude agent's session: what it is and the latest entries of its own conversation. Unknown subagents are 404.",
      }),
    ),
    HttpApiEndpoint.get('subagentEvents', '/agents/:agent/subagents/:subagent/events', {
      params: { ...agent, subagent: SubagentParam },
      success: eventStream(
        'subagent',
        SubagentEvent,
        '{"type":"entries","reset":true,"entries":[],"currentStep":"Thinking…"}',
      ),
      error: problems,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Follow a subagent's conversation",
        description:
          'Server-sent events: the subagent after each change, such as its end, and its entries, starting with a reset.',
      }),
    ),
    HttpApiEndpoint.get('screen', '/agents/:agent/screen', {
      params: agent,
      success: Screen,
      error: [...problems, Problems.Conflict],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Read the screen',
        description: "The agent pane's visible screen, with colours. It never moves the focus.",
      }),
    ),
    HttpApiEndpoint.post('prompt', '/agents/:agent/prompt', {
      params: agent,
      payload: PromptRequest,
      success: HttpApiSchema.NoContent,
      error: [...problems, Problems.Conflict, Problems.Validation],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Send a prompt',
        description: 'Types the prompt into the agent and submits it, without waiting for a reply.',
      }),
    ),
    HttpApiEndpoint.post('keys', '/agents/:agent/keys', {
      params: agent,
      payload: KeysRequest,
      success: HttpApiSchema.NoContent,
      error: [...problems, Problems.Conflict, Problems.Validation],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Press keys',
        description: 'Presses the keys in the agent, such as an approval choice.',
      }),
    ),
    HttpApiEndpoint.post('text', '/agents/:agent/text', {
      params: agent,
      payload: TypeRequest,
      success: HttpApiSchema.NoContent,
      error: [...problems, Problems.Conflict, Problems.Validation],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Type text',
        description:
          "Types the text into the agent's terminal as it is, such as an answer to a waiting dialog. It never presses Enter: the owner submits with the `enter` key.",
      }),
    ),
    HttpApiEndpoint.post('answer', '/agents/:agent/answer', {
      params: agent,
      payload: AnswerRequest,
      success: HttpApiSchema.NoContent,
      error: [...problems, Problems.Conflict, Problems.Validation],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Answer a question',
        description:
          "Answers the agent's waiting question call with the chosen options by pressing the keys of its dialog, and submits it. Answers `409` and presses nothing when the call is not the latest entry of a blocked Claude agent, has a result, or is not on the agent's screen.",
      }),
    ),
    HttpApiEndpoint.post('chat', '/agents/:agent/chat', {
      params: agent,
      payload: ChatRequest,
      success: HttpApiSchema.NoContent,
      error: [...problems, Problems.Conflict, Problems.Validation],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Chat about a question',
        description:
          "Chooses Chat about this in the agent's waiting question dialog, or presses Escape in a dialog without that row: Claude stops the questions unanswered and waits for the owner's message. Answers `409` and presses nothing when the call is not the latest entry of a Claude agent, has a result, or its fresh dialog, with the rows below the options where the call puts them, is not on the agent's screen.",
      }),
    ),
    HttpApiEndpoint.post('seen', '/agents/:agent/seen', {
      params: agent,
      success: HttpApiSchema.NoContent,
      error: problems,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Mark as seen',
        description: 'Remembers that the owner saw the current completion of a done agent.',
      }),
    ),
    HttpApiEndpoint.post('close', '/agents/:agent/close', {
      params: agent,
      payload: CloseRequest,
      success: HttpApiSchema.NoContent,
      error: [...problems, Problems.Conflict, Problems.Validation],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Close an agent',
        description:
          "Removes the agent's linked worktree and closes its Herdr workspace with every agent in it. The branch stays. Without force, a worktree with changes is not removed (409).",
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Agents',
      description: 'Read and drive the Herdr agents.',
    }),
  );

const planets = HttpApiGroup.make('planets')
  .add(
    HttpApiEndpoint.get('list', '/planets', {
      success: Planets,
      error: Problems.ServiceUnavailable,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'List the planets',
        description:
          'The planets, the registered git repositories below the repositories root that work can start in. It reads only their folders.',
      }),
    ),
    HttpApiEndpoint.get('others', '/other-repositories', {
      success: OtherRepositories,
      error: Problems.ServiceUnavailable,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'List the other repositories',
        description:
          'The git repositories below the repositories root that are not planets, which Register makes a planet. It reads every folder below the root, so the app asks for it only when the owner opens the list.',
      }),
    ),
    HttpApiEndpoint.post('register', '/planets', {
      payload: RegisterPlanetRequest,
      success: HttpApiSchema.NoContent,
      error: [Problems.NotFound, Problems.Conflict, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Register a planet',
        description:
          'Makes a git repository below the repositories root a planet, at the autonomy level manual.',
      }),
    ),
    HttpApiEndpoint.get('preflight', '/planets/:planet/preflight', {
      params: { planet: PlanetParam },
      success: Preflight,
      error: Problems.NotFound,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Read a planet's preflight",
        description:
          "Checks the planet's default branch and CI on its forge; a forge that cannot be read makes the result no-go.",
      }),
    ),
    HttpApiEndpoint.put('chooseAutonomy', '/planets/:planet/autonomy', {
      params: { planet: PlanetParam },
      payload: ChooseAutonomyRequest,
      success: HttpApiSchema.NoContent,
      error: [
        Problems.NotFound,
        Problems.Validation,
        Problems.ServiceUnavailable,
        Problems.Conflict,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Choose a planet's autonomy level",
        description:
          'Sets the level the owner chose: manual, missions or autopilot. Preflight still lowers it to manual on no-go, and autopilot to missions when the planet does not deploy (spec 038). On a forge Pocket Comms does not support only manual may be chosen; missions and autopilot answer 409 (spec 041).',
      }),
    ),
    HttpApiEndpoint.put('allowApps', '/planets/:planet/apps', {
      params: { planet: PlanetParam },
      payload: AllowAppsRequest,
      success: HttpApiSchema.NoContent,
      error: [Problems.NotFound, Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Set the apps a planet may deploy',
        description:
          "Replaces the planet's allowed apps. A release naming another app fails the deploy check, so the planet does not deploy it (spec 037).",
      }),
    ),
    HttpApiEndpoint.delete('unregister', '/planets/:planet', {
      params: { planet: PlanetParam },
      success: HttpApiSchema.NoContent,
      error: [Problems.NotFound, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Unregister a planet',
        description:
          'Removes the planet and its settings. Its agents and worktrees keep running and fall under Other.',
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Planets',
      description: 'The repositories the owner registered, and their preflight (spec 034).',
    }),
  );

const tasks = HttpApiGroup.make('tasks')
  .add(
    HttpApiEndpoint.post('create', '/tasks', {
      payload: CreateTaskRequest,
      success: TaskCreated.pipe(HttpApiSchema.status(201)),
      error: [Problems.Conflict, Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Start a task',
        description:
          "Creates a Herdr worktree on a new branch from the planet's default remote branch, without moving the focus, and optionally starts an agent in it with the task as its first prompt.",
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Tasks',
      description: 'Start new work in a Herdr worktree.',
    }),
  );

const planet = { planet: PlanetParam };

const issues = HttpApiGroup.make('issues')
  .add(
    HttpApiEndpoint.get('list', '/planets/:planet/issues', {
      params: planet,
      success: IssueList,
      error: [Problems.NotFound, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List a planet's issues",
        description:
          "The open issues of the planet's `origin` repository on its forge, each with its suggested branch, the worktrees and agents that work on it, and whether it is in progress.",
      }),
    ),
    HttpApiEndpoint.post('implement', '/planets/:planet/issues/:number/implement', {
      params: { ...planet, number: IssueNumberParam },
      payload: ImplementIssueRequest,
      success: IssueTaskCreated.pipe(HttpApiSchema.status(201)),
      error: [
        Problems.NotFound,
        Problems.Conflict,
        Problems.Validation,
        Problems.ServiceUnavailable,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Implement an issue with Claude',
        description:
          "Reads the open issue from the planet's forge and starts a task as `POST /tasks` does, with a Claude agent and the issue as its first prompt. Then it adds the `status/in-progress` label to the issue, creating the label when the repository has none; a failed label write leaves the task started and is reported in `markNote`.",
      }),
    ),
    HttpApiEndpoint.post('sendOnMission', '/planets/:planet/issues/:number/mission', {
      params: { ...planet, number: IssueNumberParam },
      payload: SendOnMissionRequest,
      success: Mission.pipe(HttpApiSchema.status(201)),
      error: [
        Problems.NotFound,
        Problems.Conflict,
        Problems.Validation,
        Problems.ServiceUnavailable,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Send an issue on a mission',
        description:
          "Computes the planet's preflight again and, when its autonomy level in effect is missions, sets the lane label as the mission bot and queues the mission (spec 035). Refused without the bot token, at manual, on no-go, or when the issue is closed or on a mission already.",
      }),
    ),
    HttpApiEndpoint.post('close', '/planets/:planet/issues/:number/close', {
      params: { ...planet, number: IssueNumberParam },
      success: HttpApiSchema.NoContent,
      error: [Problems.NotFound, Problems.Conflict, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Close an issue',
        description:
          "Reads the issue from the planet's forge again and sets its state to closed; nothing else of the issue changes. An issue that is closed already answers 204 without a write. The planet's worktrees and agents stay as they are.",
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Issues',
      description: "Read a planet's issues on its forge, implement one or close one.",
    }),
  );

const brainstorm = HttpApiGroup.make('brainstorm')
  .add(
    HttpApiEndpoint.get('state', '/brainstorm', {
      success: BrainstormState,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Read the brainstorm',
        description: 'The one brainstorm with Pi, or why it is not set up.',
      }),
    ),
    HttpApiEndpoint.get('events', '/brainstorm/events', {
      query: {
        after: Schema.optionalKey(
          Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)).pipe(
            Schema.annotateEncoded({
              description:
                'Replay the entries after this number first, the last one the reader has; all when missing.',
              examples: ['12'],
            }),
          ),
        ),
      },
      // Named events like the other streams, so the document describes the JSON each one carries.
      success: eventStream('brainstorm', BrainstormEvent, '{"kind":"delta","text":"Nice"}'),
      error: Problems.Validation,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Follow the brainstorm',
        description:
          'Server-sent events: the entries after `after`, the reply Pi has written so far, then new entries and the text Pi writes, each once. Read the state again when an entry says a turn began or ended.',
      }),
    ),
    HttpApiEndpoint.get('entries', '/brainstorm/entries', {
      query: {
        after: Schema.optionalKey(
          Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)).pipe(
            Schema.annotateEncoded({
              description:
                'Only the entries after this number, the last one the reader has; all when missing.',
              examples: ['12'],
            }),
          ),
        ),
      },
      success: BrainstormEntries,
      error: Problems.Validation,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Read the brainstorm entries',
        description:
          'The stored entries after `after`, once, for a client that cannot follow the events stream, such as the Herdr mod. The reply Pi is still writing is only in the stream.',
      }),
    ),
    HttpApiEndpoint.post('send', '/brainstorm/messages', {
      payload: BrainstormMessageRequest,
      success: HttpApiSchema.NoContent,
      error: [Problems.Conflict, Problems.Validation],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Send a message to Pi',
        description:
          "Adds the owner's message and starts Pi's answer without waiting for it. While Pi answers, a message is refused (409).",
      }),
    ),
    HttpApiEndpoint.post('decide', '/brainstorm/proposals/:proposal/decision', {
      params: { proposal: ProposalParam },
      payload: ProposalDecisionRequest,
      success: HttpApiSchema.NoContent,
      error: [
        Problems.NotFound,
        Problems.Conflict,
        Problems.Validation,
        Problems.ServiceUnavailable,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Decide on a proposal',
        description:
          "Creates the proposed issue as shown, with only its title and body, in the planet's repository on its forge; or applies a proposed edit, setting only the issue's title and body, when they are unchanged since Pi read them; or discards either. Then tells Pi. A proposal is decided once.",
      }),
    ),
    HttpApiEndpoint.post('reset', '/brainstorm/reset', {
      success: HttpApiSchema.NoContent,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Start a new brainstorm',
        description: 'Stops a running answer and replaces the brainstorm with an empty one.',
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Brainstorm',
      description:
        "Brainstorm with Pi and turn ideas into issues the owner approves, on each planet's forge.",
    }),
  );

export const ImageUpload = Schema.Uint8Array.pipe(
  HttpApiSchema.asUint8Array({ contentType: 'application/octet-stream' }),
).annotate({
  identifier: 'ImageUpload',
  description: 'One JPEG or PNG image of at most 10 MB, as the raw bytes.',
  examples: [],
});

export const UploadedImage = Schema.Struct({ id: ImageId }).annotate({
  identifier: 'UploadedImage',
  description: 'The uploaded image, by the id a prompt attaches it with.',
});

const ImageBytes = Schema.Uint8Array.pipe(
  HttpApiSchema.asUint8Array({ contentType: 'image/jpeg' }),
).annotate({ description: 'The image, as `image/jpeg` or `image/png`.', examples: [] });

const images = HttpApiGroup.make('images')
  .add(
    HttpApiEndpoint.post('upload', '/images', {
      payload: ImageUpload,
      success: UploadedImage.pipe(HttpApiSchema.status(201)),
      error: [Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Upload an image',
        description:
          'Keeps one JPEG or PNG image, checked by its content, under an id the server makes. A prompt or a task attaches it by that id.',
      }),
    ),
    HttpApiEndpoint.get('read', '/images/:image', {
      params: { image: ImageId },
      success: ImageBytes,
      error: Problems.NotFound,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Read an image',
        description: 'An uploaded image, with its own content type. Images go after 30 days.',
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Images',
      description: 'Images the owner attaches to a prompt or a task.',
    }),
  );

const activity = HttpApiGroup.make('activity')
  .add(
    HttpApiEndpoint.get('activity', '/activity', {
      success: Activity,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Read the activity timeline',
        description:
          'What happened across the agents: new and gone agents, status changes, and the prompts and keys sent from the app.',
      }),
    ),
    HttpApiEndpoint.get('events', '/activity/events', {
      success: eventStream('activity', Activity, '{"events":[]}'),
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Follow the activity timeline',
        description: 'Server-sent events: the timeline at once and after every change.',
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Activity',
      description: 'A timeline of what happened across the agents.',
    }),
  );

// The devices that get a notification: `@smotastic/pocket-push`'s group (pocket-factory ADR 0019),
// with its own 503 problem; comms adds its guard, its 422 and its prefix.
const push = PushApiGroup.middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Push',
      description: 'The devices that get a notification when an agent needs the owner.',
    }),
  );

export const QuickReplies = Schema.Struct({
  replies: Schema.Array(
    Schema.String.check(Schema.isMaxLength(200)).annotate({
      description:
        'One reply; it is saved trimmed, on one line, not blank and different from the others.',
      examples: ['Run the tests first'],
    }),
  )
    .check(Schema.isMaxLength(20))
    .annotate({
      description: 'The replies in the order the app shows them; at most 20.',
      examples: [['Go ahead', 'Commit and open a PR']],
    }),
}).annotate({
  identifier: 'QuickReplies',
  description: "The owner's quick replies, one list for every conversation.",
});

const quickReplies = HttpApiGroup.make('quickReplies')
  .add(
    HttpApiEndpoint.get('list', '/quick-replies', {
      success: QuickReplies,
      error: Problems.ServiceUnavailable,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Read the quick replies',
        description:
          "The owner's quick replies; until the owner saves their own, Go ahead and Commit and open a PR.",
      }),
    ),
    HttpApiEndpoint.put('replace', '/quick-replies', {
      payload: QuickReplies,
      success: QuickReplies,
      error: [Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Replace the quick replies',
        description: 'Saves the list in place of the old one and answers it as saved.',
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Quick replies',
      description: "The owner's own replies, offered with one tap in every conversation.",
    }),
  );

// ── Models and usage (spec 048) ─────────────────────────────────────────────────────────────

const ModelName = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)).annotate({
  description: 'A model the agent takes: a Claude alias, or a Pi model as `provider/id`.',
  examples: ['sonnet'],
});

export const ModelOption = Schema.Struct({
  id: ModelName,
  label: Schema.String.annotate({ description: 'The words the app shows.', examples: ['Sonnet'] }),
}).annotate({ identifier: 'ModelOption', description: 'A model the owner may choose.' });

export const ModelChoice = Schema.Struct({
  choices: Schema.Array(ModelOption).annotate({
    description: 'The models offered besides Default.',
    examples: [[{ id: 'opus', label: 'Opus' }]],
  }),
  default: optional(ModelName, {
    description: "The owner's default; none is Default, the agent's own.",
    examples: ['opus'],
  }),
}).annotate({
  identifier: 'ModelChoice',
  description: 'The models of one kind and its default.',
  examples: [{ choices: [{ id: 'opus', label: 'Opus' }], default: 'opus' }],
});

export const BrainstormModelChoice = Schema.Struct({
  ...ModelChoice.fields,
  setUp: Schema.Boolean.annotate({
    description: 'The brainstorm is set up; otherwise it offers no model.',
    examples: [true],
  }),
}).annotate({
  identifier: 'BrainstormModelChoice',
  description: "The brainstorm's models and its default.",
  examples: [
    {
      choices: [{ id: 'openai/gpt-6-luna', label: 'GPT-6 Luna · openai' }],
      default: 'openai/gpt-6-luna',
      setUp: true,
    },
  ],
});

export const ModelSettings = Schema.Struct({
  claude: ModelChoice,
  pi: ModelChoice,
  missions: ModelChoice,
  brainstorm: BrainstormModelChoice,
}).annotate({
  identifier: 'ModelSettings',
  description: 'The model defaults of Settings for Claude, Pi, missions and the brainstorm.',
});

const defaultField = (examples: ReadonlyArray<string>) =>
  optional(Schema.String.check(Schema.isMaxLength(200)), {
    description: 'One of the offered models; empty or none is Default.',
    examples,
  });

export const ModelDefaultsRequest = Schema.Struct({
  claude: defaultField(['opus']),
  pi: defaultField(['openai/gpt-6-luna']),
  missions: defaultField(['sonnet']),
  brainstorm: defaultField(['openai/gpt-6-luna']),
}).annotate({
  identifier: 'ModelDefaultsRequest',
  description: 'The model defaults to save, in place of the saved ones.',
});

export const ChangeModelRequest = Schema.Struct({ model: ModelName }).annotate({
  identifier: 'ChangeModelRequest',
  description: 'The model the agent goes on with, one its kind offers.',
});

const Tokens = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const UsageCost = Schema.Struct({
  usd: Schema.Finite.annotate({ description: 'US dollars.', examples: [1.25] }),
  estimated: Schema.Boolean.annotate({
    description: "Comms worked it out from list prices; otherwise it is the agent's own.",
    examples: [true],
  }),
}).annotate({ identifier: 'UsageCost', description: 'A cost in US dollars.' });

const usageFields = {
  inputTokens: Tokens.annotate({
    description: 'Input tokens, cache reads and writes counted in.',
    examples: [125000],
  }),
  outputTokens: Tokens.annotate({ description: 'Output tokens.', examples: [3400] }),
  cost: optional(UsageCost, {
    description: 'The cost; none when no price is known.',
    examples: [{ usd: 1.25, estimated: true }],
  }),
};

export const AgentUsage = Schema.Struct({
  model: optional(Schema.String, {
    description: 'The model of the newest answer.',
    examples: ['claude-opus-5-5'],
  }),
  ...usageFields,
}).annotate({ identifier: 'AgentUsage', description: "An agent's model and usage." });

export const LimitWindow = Schema.Struct({
  name: Schema.String.annotate({
    description: "Claude's limit: `five_hour` or `seven_day`.",
    examples: ['five_hour'],
  }),
  usedPercent: Schema.Finite.annotate({ description: 'How much is used.', examples: [42] }),
  resetsAt: Millis,
}).annotate({ identifier: 'LimitWindow', description: "One of Claude's usage limits." });

export const OverallUsage = Schema.Struct({
  limits: optional(
    Schema.Struct({
      at: Millis,
      windows: Schema.Array(LimitWindow).annotate({
        description: 'The limits that have not reset since the report.',
        examples: [[{ name: 'five_hour', usedPercent: 42, resetsAt: 1793391381245 }]],
      }),
    }).annotate({ identifier: 'LimitReport', description: 'A mission status-line report.' }),
    {
      description: "Claude's usage limits from the newest mission report; none before the first.",
      examples: [{ at: 1793391381245, windows: [] }],
    },
  ),
  today: Schema.Struct(usageFields).annotate({
    identifier: 'TodayUsage',
    description: "Today's usage over the live agents.",
    examples: [{ inputTokens: 125000, outputTokens: 3400, cost: { usd: 1.25, estimated: true } }],
  }),
}).annotate({ identifier: 'OverallUsage', description: 'The usage for the overview.' });

const models = HttpApiGroup.make('models')
  .add(
    HttpApiEndpoint.get('settings', '/models', {
      success: ModelSettings,
      error: Problems.ServiceUnavailable,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Read the model defaults',
        description: 'The models of Claude, Pi and missions and the defaults the owner set.',
      }),
    ),
    HttpApiEndpoint.put('saveDefaults', '/models/defaults', {
      payload: ModelDefaultsRequest,
      success: ModelSettings,
      error: [Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Save the model defaults',
        description:
          'Saves the defaults in place of the old ones; a model not offered is 422. A new brainstorm model is chosen at once and kept only when the brainstorm takes it.',
      }),
    ),
    HttpApiEndpoint.post('change', '/agents/:agent/model', {
      params: agent,
      payload: ChangeModelRequest,
      success: HttpApiSchema.NoContent,
      error: [...problems, Problems.Conflict, Problems.Validation],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Change an agent's model",
        description:
          'Sends `/model <model>` to an idle or done Claude or Pi agent. Any other status is `409`; an agent without a conversation is 404.',
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Models',
      description: 'The models the agents start on and run on.',
    }),
  );

const usage = HttpApiGroup.make('usage')
  .add(
    HttpApiEndpoint.get('agent', '/agents/:agent/usage', {
      params: agent,
      success: AgentUsage,
      error: problems,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Read an agent's usage",
        description:
          "The model, tokens and cost of a Claude or Pi agent's conversation; Claude's cost is estimated. Other agents have none (404).",
      }),
    ),
    HttpApiEndpoint.get('overall', '/usage', {
      query: {
        since: Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)).pipe(
          Schema.annotateEncoded({
            description: "Today's start on the owner's device, in epoch milliseconds.",
            examples: ['1793318400000'],
          }),
        ),
      },
      success: OverallUsage,
      error: [Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Read the usage',
        description:
          "Claude's usage limits from the newest mission report, and the live agents' usage since `since`.",
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Usage',
      description: 'The tokens, cost and usage limits of the agents.',
    }),
  );

// ── Voice messages ────────────────────────────────────────────────────────────────────────

export const SpeechUpload = Schema.Uint8Array.pipe(
  HttpApiSchema.asUint8Array({ contentType: 'application/octet-stream' }),
).annotate({
  identifier: 'SpeechUpload',
  description: 'One voice message of at most 5 MB, as the raw bytes of what the browser recorded.',
  examples: [],
});

export const SpeechText = Schema.Struct({
  text: Schema.String.annotate({
    description: 'The words of the voice message, trimmed; empty when none were heard.',
    examples: ['Idea: dark mode for pocket-home'],
  }),
}).annotate({ identifier: 'SpeechText', description: 'The words of a voice message.' });

export const SpeechState = Schema.Struct({
  available: Schema.Boolean.annotate({
    description: 'The server has a speech service set up, so the composers offer Record voice.',
    examples: [true],
  }),
}).annotate({ identifier: 'SpeechState', description: 'Whether voice messages work.' });

const speech = HttpApiGroup.make('speech')
  .add(
    HttpApiEndpoint.get('state', '/speech', { success: SpeechState }).annotateMerge(
      OpenApi.annotations({
        summary: 'Say whether voice messages work',
        description: 'Whether the server has a speech service set up, for every composer.',
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post('transcribe', '/speech/transcriptions', {
      payload: SpeechUpload,
      success: SpeechText,
      error: [Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Transcribe a voice message',
        description:
          'Checks the voice message by its content (MP4, WebM, Ogg, WAV or MP3), has the speech service transcribe it in the language it detects, and answers the words. Nothing of the voice message is kept.',
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Speech',
      description: 'Voice messages turned into text for the composers.',
    }),
  );

// ── The flight archive (spec 042) ────────────────────────────────────────────────────────────

export const FlightArchive = Schema.Struct({
  url: Schema.NullOr(Schema.String).annotate({
    description:
      "The git URL of the instance's flight archive, where full flights push their specs, plans and tasks; null when the instance names none.",
    examples: ['http://localhost:3000/smotastic/flight-archive.git'],
  }),
}).annotate({
  identifier: 'FlightArchive',
  description: "Where this instance's flight archive is.",
});

const Labels = Schema.Record(Schema.String, Schema.String);

// Alertmanager and Grafana send many more fields, and add new ones over time; the webhook schemas
// declare them as allowed, so a new field never loses an alert.
const OtherFields = Schema.Record(Schema.String, Schema.Unknown);

export const AlertInWebhook = Schema.StructWithRest(
  Schema.Struct({
    status: Schema.Literals(['firing', 'resolved']).annotate({
      description: 'Whether the alert fires or resolved.',
      examples: ['firing'],
    }),
    labels: Labels.annotate({
      description: 'The alert labels; `alertname` names it, `planet` picks the planet.',
      examples: [{ alertname: 'VmDiskFilling', severity: 'warning' }],
    }),
    annotations: optional(Labels, {
      description: 'The annotations; `summary` titles the to-do, `description` explains it.',
      examples: [{ summary: 'Colima VM disk / is 84 % full' }],
    }),
    startsAt: Schema.String.check(Schema.isMinLength(10), Schema.isMaxLength(64)).annotate({
      description: 'When the firing started, as an RFC 3339 time.',
      examples: ['2026-12-05T08:14:00Z'],
    }),
    endsAt: optional(Schema.String.check(Schema.isMaxLength(64)), {
      description: 'When the alert resolved, for a resolved alert.',
      examples: ['2026-12-05T09:00:00Z'],
    }),
    fingerprint: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)).annotate({
      description: 'The alert by its labels; with `startsAt` it names one firing.',
      examples: ['3f9a1c2b7d4e5f60'],
    }),
    generatorURL: optional(Schema.String.check(Schema.isMaxLength(4_000)), {
      description: 'Where the alert comes from.',
      examples: ['http://localhost:9090/graph?g0.expr=up'],
    }),
    dashboardURL: optional(Schema.String.check(Schema.isMaxLength(4_000)), {
      description: "Grafana's dashboard of the alert.",
      examples: ['http://localhost:3001/d/abc'],
    }),
    panelURL: optional(Schema.String.check(Schema.isMaxLength(4_000)), {
      description: "Grafana's panel of the alert.",
      examples: ['http://localhost:3001/d/abc?viewPanel=2'],
    }),
  }),
  [OtherFields],
).annotate({
  identifier: 'AlertInWebhook',
  description: 'One alert of an Alertmanager or Grafana webhook; other fields are ignored.',
});

export const AlertWebhook = Schema.StructWithRest(
  Schema.Struct({
    alerts: Schema.Array(AlertInWebhook)
      .check(Schema.isMaxLength(500))
      .annotate({
        description: 'The alerts of the group.',
        examples: [
          [
            {
              status: 'firing',
              labels: { alertname: 'VmDiskFilling' },
              startsAt: '2026-12-05T08:14:00Z',
              fingerprint: '3f9a1c2b7d4e5f60',
            },
          ],
        ],
      }),
  }),
  [OtherFields],
).annotate({
  identifier: 'AlertWebhook',
  description: 'An Alertmanager or Grafana webhook; only its alerts are read.',
});

export const AlertsReceived = Schema.Struct({
  created: Schema.Array(Schema.String).annotate({
    description: 'The ids of the new to-dos.',
    examples: [['2026-12-05-vm-disk-filling']],
  }),
  changed: Schema.Array(Schema.String).annotate({
    description: 'The ids of the to-dos the alerts changed.',
    examples: [[]],
  }),
}).annotate({ identifier: 'AlertsReceived', description: 'What the alerts did to the to-dos.' });

export const TodoIdParam = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9._-]{1,100}$/u),
).annotate({ description: "The to-do's id.", examples: ['2026-12-05-vm-disk-filling'] });

const IsoTime = Schema.String.annotate({
  description: 'An ISO time.',
  examples: ['2026-12-05T08:14:30.000Z'],
});

const todoSummaryFields = {
  id: TodoIdParam,
  title: Schema.String.annotate({ description: 'The title.', examples: ['Disk is 84 % full'] }),
  source: Schema.Literal('alert').annotate({
    description: 'Where the to-do comes from.',
    examples: ['alert'],
  }),
  planet: Schema.String.annotate({
    description: 'The planet an investigation runs on.',
    examples: ['pocket-cloud'],
  }),
  status: Schema.Literals(['open', 'done']).annotate({
    description: 'Open work, or done.',
    examples: ['open'],
  }),
  created: IsoTime,
  resolved: Schema.NullOr(Schema.String).annotate({
    description: 'When its alert resolved.',
    examples: [null],
  }),
};

const InvestigationRef = Schema.Struct({
  branch: Schema.String.annotate({
    description: "The investigation's branch.",
    examples: ['chore/investigate-2026-12-05-vm-disk-filling'],
  }),
  agent: Schema.String.annotate({
    description: "The investigation's agent name.",
    examples: ['chore-investigate-2026-12-05-vm'],
  }),
}).annotate({ identifier: 'InvestigationRef', description: 'The investigation of a to-do.' });

export const TodoSummary = Schema.Struct({
  ...todoSummaryFields,
  investigation: Schema.NullOr(InvestigationRef).annotate({
    description: 'The investigation, when one started.',
    examples: [null],
  }),
}).annotate({ identifier: 'TodoSummary', description: 'A to-do as the lists show it.' });

const TodoStateSchema = Schema.Literals(['open', 'closed-by-itself', 'done']).annotate({
  description:
    'Open; closed by itself (its alert resolved before anyone investigated); or done in another way.',
  examples: ['closed-by-itself'],
});

export const Todo = Schema.Struct({
  ...todoSummaryFields,
  startsAt: IsoTime,
  labels: Labels.annotate({
    description: "The alert's labels.",
    examples: [{ alertname: 'VmDiskFilling' }],
  }),
  description: Schema.String.annotate({
    description: "The alert's description, Markdown.",
    examples: ['Check `docker system df`.'],
  }),
  links: Schema.Array(
    Schema.Struct({
      label: Schema.String.annotate({ description: 'What the link shows.', examples: ['Source'] }),
      url: Schema.String.annotate({
        description: 'The link.',
        examples: ['http://localhost:9090/graph'],
      }),
    }).annotate({ identifier: 'TodoLink', description: 'A link of the alert.' }),
  ).annotate({ description: "The alert's links.", examples: [[]] }),
  diagnosis: Schema.NullOr(Schema.String).annotate({
    description: "The investigation's diagnosis, Markdown.",
    examples: [null],
  }),
  investigation: Schema.NullOr(
    Schema.Struct({
      ...InvestigationRef.fields,
      live: Schema.Boolean.annotate({
        description: 'Its agent still runs.',
        examples: [true],
      }),
    }).annotate({
      identifier: 'TodoInvestigation',
      description: 'The investigation, live or not.',
    }),
  ).annotate({ description: 'The investigation, when one started.', examples: [null] }),
  otherFirings: Schema.Array(
    Schema.Struct({
      id: TodoIdParam,
      state: TodoStateSchema,
      startsAt: IsoTime,
    }).annotate({ identifier: 'OtherFiring', description: 'Another firing of the same alert.' }),
  ).annotate({
    description: 'The other firings of the same alert, newest first.',
    examples: [[]],
  }),
}).annotate({ identifier: 'Todo', description: 'One to-do with its details.' });

// --- The memory core screen (spec 052) ---

const Configured = Schema.Boolean.annotate({
  description: 'The instance has a memory core.',
  examples: [true],
});

const EntryKindSchema = Schema.Literals(['todo', 'note']).annotate({
  description: 'The kind of the entry.',
  examples: ['note'],
});

export const MemoryTodoRow = Schema.Struct({
  ...TodoSummary.fields,
  state: TodoStateSchema,
  firings: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).annotate({
    description: 'How many to-dos the alert made.',
    examples: [3],
  }),
}).annotate({
  identifier: 'MemoryTodoRow',
  description: "One alert's row: its latest firing, its state and how often it fired.",
});

export const MemoryTodoList = Schema.Struct({
  configured: Configured,
  rows: Schema.Array(MemoryTodoRow).annotate({
    description: 'One row per alert, newest first by the latest firing.',
    examples: [[]],
  }),
}).annotate({ identifier: 'MemoryTodoList', description: 'Every to-do, as one row per alert.' });

export const NoteIdParam = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9._-]{1,100}$/u),
).annotate({ description: "The note's id.", examples: ['docker-build-cache'] });

const noteSummaryFields = {
  id: NoteIdParam,
  title: Schema.String.annotate({
    description: "The note's first heading, or its id.",
    examples: ['Disk fills from the Docker build cache'],
  }),
  tags: Schema.Array(Schema.String).annotate({ description: 'The tags.', examples: [['disk']] }),
  created: IsoTime,
  summary: Schema.String.annotate({
    description: 'One line that says what the note holds; empty for a note from before spec 055.',
    examples: ['docker builder prune frees the disk when the build cache fills it.'],
  }),
  planet: Schema.NullOr(Schema.String).annotate({
    description: 'The planet the note is about; null for every planet or none.',
    examples: ['pocket-cloud'],
  }),
  updated: IsoTime,
};

const NoteTag = Schema.String.annotate({ description: 'A tag.', examples: ['docker'] });

export const NoteInput = Schema.Struct({
  summary: Schema.String.annotate({
    description: 'One line, 1 to 200 characters, that says what the note holds.',
    examples: ['docker builder prune frees the disk when the build cache fills it.'],
  }),
  planet: Schema.NullOr(Schema.String).annotate({
    description:
      "The planet the note is about, one of the instance's planets; null for every planet.",
    examples: ['pocket-cloud'],
  }),
  tags: Schema.Array(NoteTag).annotate({
    description:
      'At most 20 tags, each one word of letters, digits, -, _, / or . (up to 50 characters); duplicates are dropped.',
    examples: [['disk', 'docker']],
  }),
  body: Schema.String.annotate({
    description:
      'The body, Markdown, 1 to 20 000 characters; its first `# ` heading is the title, and `[[id]]` links another entry.',
    examples: ['# Disk fills from the Docker build cache\n\nRun `docker builder prune`.'],
  }),
}).annotate({ identifier: 'NoteInput', description: 'What a write of a note sends.' });

export const NoteCreateRequest = Schema.Struct({
  id: NoteIdParam,
  ...NoteInput.fields,
}).annotate({ identifier: 'NoteCreateRequest', description: 'A new note and its id.' });

export const NoteSummary = Schema.Struct(noteSummaryFields).annotate({
  identifier: 'NoteSummary',
  description: 'A note as the list shows it.',
});

export const NoteList = Schema.Struct({
  configured: Configured,
  notes: Schema.Array(NoteSummary).annotate({
    description: 'Every note, newest first.',
    examples: [[]],
  }),
}).annotate({ identifier: 'NoteList', description: 'The notes of the memory core.' });

export const Note = Schema.Struct({
  ...noteSummaryFields,
  body: Schema.String.annotate({
    description: 'The body, Markdown.',
    examples: ['# Disk fills from the Docker build cache\n\nSee [[2026-12-04-disk-full]].'],
  }),
  links: Schema.Array(
    Schema.Struct({
      id: Schema.String.annotate({
        description: "The entry's id.",
        examples: ['2026-12-04-disk-full'],
      }),
      kind: EntryKindSchema,
      title: Schema.String.annotate({
        description: "The entry's title.",
        examples: ['Disk is 91 % full'],
      }),
    }).annotate({ identifier: 'NoteLink', description: 'An entry a wiki link names.' }),
  ).annotate({
    description: 'The entries the wiki links `[[id]]` name; a link to no entry is left out.',
    examples: [[]],
  }),
}).annotate({ identifier: 'Note', description: 'One note with its body.' });

export const MemoryChange = Schema.Struct({
  commit: Schema.String.annotate({ description: "The commit's sha.", examples: ['3f9a2c1'] }),
  at: IsoTime,
  id: Schema.String.annotate({ description: "The entry's id.", examples: ['docker-build-cache'] }),
  kind: EntryKindSchema,
  change: Schema.Literals(['added', 'changed', 'removed']).annotate({
    description: 'What the commit did to the entry.',
    examples: ['added'],
  }),
  title: Schema.String.annotate({
    description: "The entry's current title, or its id when it is gone or cannot be read.",
    examples: ['Disk fills from the Docker build cache'],
  }),
  exists: Schema.Boolean.annotate({
    description: 'The entry is in the memory core now.',
    examples: [true],
  }),
}).annotate({ identifier: 'MemoryChange', description: 'One entry a commit changed.' });

export const MemoryChanges = Schema.Struct({
  configured: Configured,
  changes: Schema.Array(MemoryChange).annotate({
    description: 'The changes of the latest 50 commits that change an entry, newest first.',
    examples: [[]],
  }),
}).annotate({ identifier: 'MemoryChanges', description: 'What changed in the memory core.' });

export const InvestigateRequest = Schema.Struct({
  agent: AgentToStart,
}).annotate({
  identifier: 'InvestigateRequest',
  description: 'Start the investigation of a to-do with this agent.',
});

export const InvestigationStarted = Schema.Struct({
  ...TaskCreated.fields,
  todoNote: optional(Schema.String, {
    description: 'Why the to-do does not name the investigation.',
    examples: ['The to-do does not name the investigation: the forge is down.'],
  }),
}).annotate({
  identifier: 'InvestigationStarted',
  description: "The investigation's new task, and its agent.",
});

export const DiagnosisRequest = Schema.Struct({
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20_000)).annotate({
    description: 'The diagnosis, Markdown: the cause, the evidence and the next steps.',
    examples: ['The build cache grew by 12 GB. Prune it with `docker builder prune`.'],
  }),
}).annotate({ identifier: 'DiagnosisRequest', description: "An investigation's diagnosis." });

const todoParams = { id: TodoIdParam };

const alerts = HttpApiGroup.make('alerts')
  .add(
    HttpApiEndpoint.post('receive', '/memory/alerts', {
      payload: AlertWebhook,
      success: AlertsReceived,
      error: Problems.ServiceUnavailable,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Receive alerts',
        description:
          'Takes an Alertmanager or Grafana webhook and writes one to-do per alert firing in the memory core: a new firing adds an open to-do and notifies the owner, a repeat updates it, a resolve closes a to-do nobody investigates. `503` when the instance has no memory core, or the write failed; a to-do that was committed but not pushed is pushed by the next call.',
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Alerts',
      description: "The owner's monitoring alerts, which become to-dos (spec 051).",
    }),
  );

// --- The memory core's setting (spec 056) ---

const GitHostName = Schema.Literals(['gitea', 'github', 'gitlab']).annotate({
  description: 'The git host of the repository: Gitea, GitHub or GitLab.',
  examples: ['github'],
});

const MemoryCoreAccessName = Schema.Literals(['token', 'mission-bot']).annotate({
  description:
    "How Pocket Comms reaches the repository: a token, or the mission bot (only on the app's Gitea).",
  examples: ['token'],
});

const MemoryCoreSettingSchema = Schema.Struct({
  host: GitHostName,
  url: Schema.String.annotate({
    description: "The repository's clone URL.",
    examples: ['https://github.com/smotastic/memory-core.git'],
  }),
  access: MemoryCoreAccessName,
  tokenSet: Schema.Boolean.annotate({
    description: 'A token is kept for the setting. The token itself is never answered.',
    examples: [true],
  }),
});

const LocalMemoryCoreSettingSchema = Schema.Struct({
  access: Schema.Literal('local').annotate({
    description: 'A local memory core: it commits on this machine and never pushes (spec 066).',
    examples: ['local'],
  }),
});

const CommitAuthorSchema = Schema.Struct({
  name: Schema.String.annotate({ description: "The author's name.", examples: ['smotastic'] }),
  email: Schema.String.annotate({
    description: "The author's email, or the git host's no-reply address.",
    examples: ['1234+smotastic@users.noreply.github.com'],
  }),
});

export const MemoryCoreSettings = Schema.Struct({
  // One flat union with the local variant after the remote one (spec 066), as `optional` makes it.
  setting: Schema.optionalKey(
    Schema.Union([
      MemoryCoreSettingSchema,
      Schema.Undefined,
      LocalMemoryCoreSettingSchema,
    ]).annotate({
      description: 'The saved setting; none when no memory core is set.',
      examples: [
        {
          host: 'github',
          url: 'https://github.com/smotastic/memory-core.git',
          access: 'token',
          tokenSet: true,
        },
      ],
    }),
  ),
  missionBotAvailable: Schema.Boolean.annotate({
    description:
      'The instance has a mission bot and its own Gitea, so the mission bot can be chosen.',
    examples: [true],
  }),
  author: optional(CommitAuthorSchema, {
    description: "Who the memory core's commits are by, once the token's user is known.",
    examples: [{ name: 'smotastic', email: '1234+smotastic@users.noreply.github.com' }],
  }),
  status: Schema.Struct({
    state: Schema.Literals(['none', 'unchecked', 'connected', 'failing', 'local']).annotate({
      description:
        '`none`: no memory core; `unchecked`: not reached since the start; `connected`: the last check, pull or push worked; `failing`: the last pull or push failed; `local`: a local memory core with no remote.',
      examples: ['connected'],
    }),
    user: optional(Schema.String, {
      description: 'The user the memory core is connected as.',
      examples: ['smotastic'],
    }),
    reason: optional(Schema.String, {
      description: 'Why the memory core fails, or why there is none.',
      examples: ['GitHub refused the token.'],
    }),
    at: optional(Schema.String, {
      description: 'When the status was found, as an ISO time.',
      examples: ['2026-12-07T10:00:00.000Z'],
    }),
  }).annotate({
    description: "The memory core's status.",
    examples: [{ state: 'connected', user: 'smotastic', at: '2026-12-07T10:00:00.000Z' }],
  }),
}).annotate({
  identifier: 'MemoryCoreSettings',
  description: "The memory core's setting, the commits' author and the status; never the token.",
});

export const MemoryCoreSettingRequest = Schema.Struct({
  host: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(20)).annotate({
      description: 'The git host: `gitea`, `github` or `gitlab`. Left out for the access `local`.',
      examples: ['github'],
    }),
  ),
  url: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(500)).annotate({
      description: "The repository's HTTP or HTTPS clone URL. Left out for the access `local`.",
      examples: ['https://github.com/smotastic/memory-core.git'],
    }),
  ),
  access: Schema.String.check(Schema.isMaxLength(20)).annotate({
    description: '`token`, `mission-bot`, or `local` for a memory core with no remote.',
    examples: ['token'],
  }),
  token: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(500)).annotate({
      description:
        'The token, for the access `token`. Leave it out to keep the saved token for the same host and server.',
      examples: ['github_pat_…'],
    }),
  ),
}).annotate({
  identifier: 'MemoryCoreSettingRequest',
  description: 'The memory core setting to check and save, in place of the saved one.',
});

const memory = HttpApiGroup.make('memory')
  .add(
    HttpApiEndpoint.get('todos', '/memory/todos', {
      success: MemoryTodoList,
      error: Problems.ServiceUnavailable,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'List every to-do per alert',
        description:
          'Every to-do of the memory core, open and done, as one row per alert (the to-dos with the same fingerprint): its latest firing, its state and how often it fired. `503` when the memory core cannot be read.',
      }),
    ),
    HttpApiEndpoint.get('notes', '/memory/notes', {
      query: {
        planet: Schema.optionalKey(
          Schema.String.annotate({
            description: 'Only the notes of this planet and the notes without a planet.',
            examples: ['pocket-cloud'],
          }),
        ),
        tag: Schema.optionalKey(
          Schema.String.annotate({
            description: 'Only the notes with this tag.',
            examples: ['docker'],
          }),
        ),
        q: Schema.optionalKey(
          Schema.String.annotate({
            description:
              'Only the notes whose title, summary, tags or body contain this text, ignoring case.',
            examples: ['build cache'],
          }),
        ),
      },
      success: NoteList,
      error: [Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'List the notes',
        description:
          'The notes of the memory core that Pocket Comms can read and that pass every given filter, newest first.',
      }),
    ),
    HttpApiEndpoint.post('createNote', '/memory/notes', {
      payload: NoteCreateRequest,
      success: Note.pipe(HttpApiSchema.status(201)),
      error: [Problems.Conflict, Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Create a note',
        description:
          'Writes `notes/<id>.md` as one commit of the memory core (spec 055). `409` when a file with this id exists, readable or not; `422` names each field that fails a check; `503` when the memory core cannot be written, or the note was committed but not pushed yet: then it is saved, goes out with the next write, and a retry answers `409`.',
      }),
    ),
    HttpApiEndpoint.get('note', '/memory/notes/:id', {
      params: { id: NoteIdParam },
      success: Note,
      error: [Problems.NotFound, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Read a note',
        description: 'One note with its Markdown body and the entries its wiki links name.',
      }),
    ),
    HttpApiEndpoint.put('replaceNote', '/memory/notes/:id', {
      params: { id: NoteIdParam },
      payload: NoteInput,
      success: Note,
      error: [Problems.NotFound, Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Replace a note',
        description:
          'Replaces the note as a whole as one commit; `created` stays and `updated` moves. `404` when no note has this id.',
      }),
    ),
    HttpApiEndpoint.delete('deleteNote', '/memory/notes/:id', {
      params: { id: NoteIdParam },
      success: HttpApiSchema.NoContent,
      error: [Problems.NotFound, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Delete a note',
        description: 'Removes the note as one commit. `404` when no note has this id.',
      }),
    ),
    HttpApiEndpoint.get('changes', '/memory/changes', {
      success: MemoryChanges,
      error: Problems.ServiceUnavailable,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'List the recent changes',
        description:
          "The entries the memory core's latest 50 commits that change an entry added, changed or removed, newest first, also commits from outside Pocket Comms.",
      }),
    ),
    HttpApiEndpoint.get('settings', '/memory/settings', {
      success: MemoryCoreSettings,
      error: Problems.ServiceUnavailable,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Read the memory core's setting",
        description:
          "The memory core's git host, repository and access, the commits' author and the status (spec 056). The token is never answered.",
      }),
    ),
    HttpApiEndpoint.put('saveSettings', '/memory/settings', {
      payload: MemoryCoreSettingRequest,
      success: MemoryCoreSettings,
      error: [Problems.Validation, Problems.Conflict, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Check and save the memory core's setting",
        description:
          "Reads the token's user, finds the repository and checks the right to push on the git host, and reaches it with git; only then keeps the setting (spec 056). Another repository gets the current history when it is empty, else its own entries are used. `422` when a field or a check fails, with the reason; `409` while the memory core has commits that are not pushed yet; `503` when git or the setting file fails.",
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Memory core',
      description:
        'The memory core screen: to-dos per alert, notes and recent changes (spec 052); the notes agents and the brainstorm keep (spec 055).',
    }),
  );

const todos = HttpApiGroup.make('todos')
  .add(
    HttpApiEndpoint.get('read', '/memory/todos/:id', {
      params: todoParams,
      success: Todo,
      error: [Problems.NotFound, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Read a to-do',
        description: 'One to-do with its alert, links, diagnosis and investigation.',
      }),
    ),
    HttpApiEndpoint.post('done', '/memory/todos/:id/done', {
      params: todoParams,
      success: Todo,
      error: [Problems.NotFound, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({ summary: 'Mark a to-do done', description: 'Closes the to-do.' }),
    ),
    HttpApiEndpoint.post('investigate', '/memory/todos/:id/investigate', {
      params: todoParams,
      payload: InvestigateRequest,
      success: InvestigationStarted.pipe(HttpApiSchema.status(201)),
      error: [
        Problems.NotFound,
        Problems.Conflict,
        Problems.Validation,
        Problems.ServiceUnavailable,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Investigate a to-do',
        description:
          "Starts a task as `POST /tasks` does on the to-do's planet, on `chore/investigate-<id>`, with the agent and the alert as its first prompt, and names the investigation in the to-do. `409` when the to-do has one already.",
      }),
    ),
    HttpApiEndpoint.post('diagnose', '/memory/todos/:id/diagnosis', {
      params: todoParams,
      payload: DiagnosisRequest,
      success: Todo,
      error: [Problems.NotFound, Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Write a to-do's diagnosis",
        description:
          "The investigation's diagnosis, written as the to-do's `## Diagnosis`; it replaces an earlier one.",
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'To-dos',
      description: "The memory core's to-dos and their investigations (spec 051).",
    }),
  );

const flightArchive = HttpApiGroup.make('flightArchive')
  .add(
    HttpApiEndpoint.get('read', '/flight-archive', { success: FlightArchive }).annotateMerge(
      OpenApi.annotations({
        summary: 'Say where the flight archive is',
        description:
          "The git URL of the instance's flight archive, from its settings, for the flight skills of every agent.",
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Flight archive',
      description:
        "The one repository of this instance that holds every planet's specs, plans and tasks.",
    }),
  );

// ── Logbook (ADR 0024) ─────────────────────────────────────────────────────────────────────

export const LogbookKind = Schema.Literals([
  'planets',
  'preflight',
  'missions',
  'autopilot',
  'agents',
]).annotate({
  description: 'What an entry is about.',
  examples: ['missions'],
});

export const LogbookEntry = Schema.Struct({
  id: Schema.String.annotate({
    description: 'The id of the entry.',
    examples: ['0c6f5bd2-5a3e-4f7a-9d61-1f0f6f1c2a3b'],
  }),
  seq: Schema.Int.annotate({
    description: 'The place of the entry in the logbook.',
    examples: [42],
  }),
  at: Millis.annotate({ description: 'When it was written, in epoch milliseconds.' }),
  kind: LogbookKind,
  type: Schema.String.annotate({
    description: 'What happened within the kind, such as `state` or `no-go`.',
    examples: ['state'],
  }),
  planet: optional(Schema.String, {
    description: 'The planet it is about; missing when it is about none.',
    examples: ['pocket-lens'],
  }),
  text: Schema.String.annotate({
    description: 'One line for the owner.',
    examples: ['Mission #7 Fix the header: working → pull request.'],
  }),
}).annotate({ identifier: 'LogbookEntry', description: 'One entry of the logbook.' });

export const LogbookPage = Schema.Struct({
  setUp: Schema.Boolean.annotate({
    description: 'Whether the logbook has its database; without it, it keeps nothing.',
    examples: [true],
  }),
  entries: Schema.Array(LogbookEntry).annotate({
    description: 'At most 50 entries, newest first.',
    examples: [[]],
  }),
  next: optional(Schema.Int, {
    description: 'Pass as `before` for the older entries; missing after the oldest.',
    examples: [12],
  }),
}).annotate({ identifier: 'LogbookPage', description: 'One page of the logbook.' });

export const LogbookChange = Schema.Struct({
  at: Schema.NullOr(Millis).annotate({
    description: 'When the newest of the new entries was written; null for the first event.',
    examples: [1793391381245],
  }),
}).annotate({ identifier: 'LogbookChange', description: 'The logbook has new entries.' });

const logbook = HttpApiGroup.make('logbook')
  .add(
    HttpApiEndpoint.get('page', '/logbook', {
      query: {
        planet: Schema.optionalKey(
          PlanetParam.annotate({ description: 'Only the entries of this planet.' }),
        ),
        kind: Schema.optionalKey(
          LogbookKind.annotate({ description: 'Only entries of this kind.' }),
        ),
        before: Schema.optionalKey(
          Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)).pipe(
            Schema.annotateEncoded({
              description: 'Only entries older than this place: the `next` of the page before.',
              examples: ['12'],
            }),
          ),
        ),
      },
      success: LogbookPage,
      error: [Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Read the logbook',
        description:
          'What happened on the planets, the missions, Autopilot and the agents, newest first, by planet and kind.',
      }),
    ),
    HttpApiEndpoint.get('events', '/logbook/events', {
      success: eventStream('logbook', LogbookChange, '{"at":1793391381245}'),
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Follow the logbook',
        description:
          'Server-sent events: one at once, then one after every write; read the page again.',
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Logbook',
      description: 'The durable record of what happened, kept forever.',
    }),
  );

// ── Attached pull requests (spec 031) ──────────────────────────────────────────────────────

const ForgePathName = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9._-]{1,100}$/u));

/** An owner: a user or group, or a GitLab group in nested groups (`group/sub`, sent escaped). */
const ForgeOwner = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9._-]{1,100}(?:\/[A-Za-z0-9._-]{1,100}){0,19}$/u),
);

export const OwnerParam = ForgeOwner.annotate({
  description:
    "The repository's owner on its planet's forge; a GitLab owner in nested groups is `group/sub`, sent as one escaped path segment.",
  examples: ['smotastic'],
});
export const RepositoryParam = ForgePathName.annotate({
  description: "The repository's name on its planet's forge.",
  examples: ['pocket-comms'],
});
export const PullRequestNumberParam = Schema.String.check(
  Schema.isPattern(/^[1-9][0-9]{0,8}$/u),
).annotate({ description: "The pull request's number in its repository.", examples: ['99'] });

export const AttachPullRequestRequest = Schema.Union([
  Schema.Struct({
    url: Schema.String.check(Schema.isMaxLength(2000)).annotate({
      description: "The pull request's page on a planet's forge.",
      examples: ['http://localhost:3000/smotastic/pocket-comms/pulls/99'],
    }),
  }).annotate({ description: 'A pull request by its page.' }),
  Schema.Struct({
    repository: Schema.String.check(Schema.isMaxLength(201)).annotate({
      description: "The planet's repository on its forge, as `owner/name`.",
      examples: ['smotastic/pocket-comms'],
    }),
    number: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 999_999_999 })).annotate({
      description: "The pull request's number in the repository.",
      examples: [99],
    }),
  }).annotate({ description: 'A pull request by its repository and number.' }),
]).annotate({
  identifier: 'AttachPullRequestRequest',
  description: 'The pull request to attach: its page, or its repository and number.',
});

export const AttachedPullRequest = Schema.Struct({
  forge: optional(ForgeName, {
    description:
      "The forge of the pull request's planet: Gitea, GitHub or GitLab (spec 067). Absent when it is not known.",
    examples: ['github'],
  }),
  owner: Schema.String.annotate({
    description: "The repository's owner.",
    examples: ['smotastic'],
  }),
  name: Schema.String.annotate({
    description: "The repository's name.",
    examples: ['pocket-comms'],
  }),
  number: Schema.Int.annotate({ description: "The pull request's number.", examples: [99] }),
  url: Schema.String.annotate({
    description: "The pull request's page on its forge.",
    examples: ['http://localhost:3000/smotastic/pocket-comms/pulls/99'],
  }),
  title: optional(Schema.String, {
    description:
      "The pull request's title, read from its forge now; absent when it is unavailable.",
    examples: ['feat(comms): attach pull requests to an agent'],
  }),
  state: optional(Schema.Literals(['open', 'merged', 'closed']), {
    description:
      "The pull request's state, read from its forge now; absent when it is unavailable.",
    examples: ['open'],
  }),
  unavailable: optional(Schema.String, {
    description: 'Why its forge cannot read the pull request now.',
    examples: ['tea cannot reach localhost: connect ECONNREFUSED.'],
  }),
}).annotate({
  identifier: 'AttachedPullRequest',
  description:
    'A pull request attached to an agent, with its title and state as its forge has them now.',
});

export const AttachedPullRequests = Schema.Struct({
  pullRequests: Schema.Array(AttachedPullRequest).annotate({
    description: 'In the order they were attached; at most 20.',
    examples: [[]],
  }),
}).annotate({
  identifier: 'AttachedPullRequests',
  description: "An agent's attached pull requests.",
});

export const DiffLine = Schema.Struct({
  kind: Schema.Literals(['context', 'added', 'removed']).annotate({
    description: 'An unchanged, added or removed line.',
    examples: ['added'],
  }),
  text: Schema.String.annotate({
    description: 'The line, without its sign.',
    examples: ['const a = 1;'],
  }),
  old: optional(Schema.Int, {
    description: 'Its number in the old file; absent for an added line.',
    examples: [12],
  }),
  new: optional(Schema.Int, {
    description: 'Its number in the new file; absent for a removed line.',
    examples: [12],
  }),
}).annotate({ identifier: 'DiffLine', description: 'One line of a hunk.' });

export const DiffHunk = Schema.Struct({
  header: Schema.String.annotate({
    description: "The hunk's header line as the diff wrote it.",
    examples: ['@@ -12,7 +12,9 @@ function name'],
  }),
  lines: Schema.Array(DiffLine).annotate({ description: 'Its lines, in order.', examples: [[]] }),
}).annotate({ identifier: 'DiffHunk', description: 'One hunk of a file.' });

export const ChangedFile = Schema.Struct({
  path: Schema.String.annotate({ description: "The file's path.", examples: ['src/theme.ts'] }),
  previousPath: optional(Schema.String, {
    description: 'Its path before a rename.',
    examples: ['src/colors.ts'],
  }),
  kind: Schema.Literals(['added', 'deleted', 'modified', 'renamed']).annotate({
    description: 'How the file changed.',
    examples: ['modified'],
  }),
  additions: Schema.Int.annotate({ description: 'Its added lines.', examples: [2] }),
  deletions: Schema.Int.annotate({ description: 'Its removed lines.', examples: [1] }),
  shown: Schema.Union([
    Schema.Struct({
      kind: Schema.tag('hunks').annotate({ description: 'Its lines show.', examples: ['hunks'] }),
      hunks: Schema.Array(DiffHunk).annotate({ description: 'Its hunks.', examples: [[]] }),
    }),
    Schema.Struct({
      kind: Schema.tag('binary').annotate({
        description: 'A binary file, whose lines do not show.',
        examples: ['binary'],
      }),
    }),
    Schema.Struct({
      kind: Schema.tag('too-large').annotate({
        description: 'Too many changed lines to show here.',
        examples: ['too-large'],
      }),
    }),
  ]).annotate({ description: 'What shows of its changes.', examples: [{ kind: 'binary' }] }),
}).annotate({ identifier: 'ChangedFile', description: 'One changed file of a pull request.' });

export const PullRequestChanges = Schema.Struct({
  pullRequest: AttachedPullRequest.annotate({
    description: 'The pull request, with its title and state read from its forge now.',
    examples: [
      {
        owner: 'smotastic',
        name: 'pocket-comms',
        number: 99,
        url: 'http://localhost:3000/smotastic/pocket-comms/pulls/99',
        title: 'feat(comms): attach pull requests to an agent',
        state: 'open',
      },
    ],
  }),
  tooLarge: Schema.Boolean.annotate({
    description:
      "The diff was too large to read, so the files come from the forge's list and show no lines.",
    examples: [false],
  }),
  files: Schema.Array(ChangedFile).annotate({
    description: "The changed files, in the forge's order.",
    examples: [[]],
  }),
}).annotate({
  identifier: 'PullRequestChanges',
  description: "An attached pull request's changed files, read from its forge now.",
});

export const CurrentWorkIssue = Schema.Struct({
  number: Schema.Int.annotate({ description: "The issue's number.", examples: [251] }),
  url: Schema.String.annotate({
    description: "The issue's page on its forge.",
    examples: ['http://localhost:3000/smotastic/pocket-comms/issues/251'],
  }),
  source: Schema.Literals(['mission', 'branch']).annotate({
    description:
      'Where the issue came from: the mission the agent carries out, or the number in its branch name.',
    examples: ['branch'],
  }),
  title: optional(Schema.String, {
    description: "The issue's title; absent when its forge cannot read it now.",
    examples: ['Show the attached pull requests in Herdr'],
  }),
}).annotate({
  identifier: 'CurrentWorkIssue',
  description: 'The issue an agent works on (spec 068).',
});

export const CurrentWork = Schema.Struct({
  issue: optional(CurrentWorkIssue, {
    description: 'The issue the agent works on; absent when it has none.',
    examples: [
      {
        number: 251,
        url: 'http://localhost:3000/smotastic/pocket-comms/issues/251',
        source: 'branch',
        title: 'Show the attached pull requests in Herdr',
      },
    ],
  }),
  pullRequests: Schema.Array(AttachedPullRequest).annotate({
    description: "The pull requests attached to the agent's conversation, in their order.",
    examples: [[]],
  }),
}).annotate({
  identifier: 'CurrentWork',
  description: "An agent's current work: its issue and its attached pull requests (spec 068).",
});

const currentWork = HttpApiGroup.make('currentWork')
  .add(
    HttpApiEndpoint.get('find', '/agents/:agent/work', {
      params: { agent: AgentParam },
      success: CurrentWork,
      error: [Problems.NotFound, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Read an agent's current work",
        description:
          "The issue of the mission the agent carries out, else the issue whose number its worktree's branch carries, read from its planet's forge; and its attached pull requests, each read from its forge now. An issue its forge cannot read has no title.",
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Current work',
      description: 'The issue and the attached pull requests of one agent, for the Herdr sidebar.',
    }),
  );

const pullRequest = {
  agent: AgentParam,
  owner: OwnerParam,
  repository: RepositoryParam,
  number: PullRequestNumberParam,
};

const pullRequests = HttpApiGroup.make('pullRequests')
  .add(
    HttpApiEndpoint.post('attach', '/agents/:agent/pull-requests', {
      params: { agent: AgentParam },
      payload: AttachPullRequestRequest,
      success: AttachedPullRequest,
      error: [
        Problems.NotFound,
        Problems.Conflict,
        Problems.Validation,
        Problems.ServiceUnavailable,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Attach a pull request to an agent',
        description:
          "Reads the pull request from its planet's forge and adds it to the agent's list, which belongs to the agent's conversation. Attaching one the agent has changes nothing. A page on a host that is no planet's forge or not of a pull request is 422, a pull request its forge cannot read 404, an agent without a conversation or with 20 pull requests 409.",
      }),
    ),
    HttpApiEndpoint.get('list', '/agents/:agent/pull-requests', {
      params: { agent: AgentParam },
      success: AttachedPullRequests,
      error: [Problems.NotFound, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List an agent's pull requests",
        description:
          'The attached pull requests in their order, each with its title and state read from its forge now, or why it is unavailable.',
      }),
    ),
    HttpApiEndpoint.delete('remove', '/agents/:agent/pull-requests/:owner/:repository/:number', {
      params: pullRequest,
      success: HttpApiSchema.NoContent,
      error: [Problems.NotFound, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Remove a pull request from an agent',
        description:
          "Removes the pull request from the agent's list; one that is not there is not an error. The forge does not change.",
      }),
    ),
    HttpApiEndpoint.get(
      'changes',
      '/agents/:agent/pull-requests/:owner/:repository/:number/changes',
      {
        params: pullRequest,
        success: PullRequestChanges,
        error: [Problems.NotFound, Problems.Conflict, Problems.ServiceUnavailable],
      },
    ).annotateMerge(
      OpenApi.annotations({
        summary: "Read an attached pull request's changes",
        description:
          "The changed files and their hunks, from the pull request's diff on its forge. A file with more than 1,500 changed lines and a binary file show none; a diff over 2 MB gives the file list only, with `tooLarge`. A pull request the agent has not attached is 404.",
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Pull requests',
      description: "The pull requests attached to an agent's conversation, and their changes.",
    }),
  );

const taskStarts = HttpApiGroup.make('taskStarts')
  .add(
    HttpApiEndpoint.get('read', '/agents/:agent/task-start', {
      params: { agent: AgentParam },
      query: {
        fromIssue: Schema.optionalKey(
          Schema.Literals(['true', 'false']).annotate({
            description: "Build the issue's task when the worktree has no kept task start.",
            examples: ['true'],
          }),
        ),
      },
      success: TaskStartResult,
      error: [Problems.NotFound, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Read an agent's task start",
        description:
          "The task start of the agent's worktree whose first prompt was not delivered, with the agent's readiness now. With `fromIssue`, an agent in a worktree of an issue without a kept start gets the issue's task built from its forge, as `uncertain`.",
      }),
    ),
    HttpApiEndpoint.post('send', '/agents/:agent/task-start/send', {
      params: { agent: AgentParam },
      payload: SendTaskStartRequest,
      success: TaskStartSent,
      error: [
        Problems.NotFound,
        Problems.Conflict,
        Problems.Validation,
        Problems.ServiceUnavailable,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Send a task start's prompt",
        description:
          'Sends the prompt only while the agent is idle and ready, never to a dialog; an `uncertain` start only with `anyway`. A delivered prompt forgets the start. Nothing to send, an agent that is not ready or an uncertain start without `anyway` is 409.',
      }),
    ),
    HttpApiEndpoint.post('dismiss', '/agents/:agent/task-start/dismiss', {
      params: { agent: AgentParam },
      success: HttpApiSchema.NoContent,
      error: [Problems.NotFound, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Dismiss an agent's task start",
        description: 'Forgets the task start without sending anything.',
      }),
    ),
    HttpApiEndpoint.post('startAgent', '/planets/:planet/issues/:number/start-agent', {
      params: { planet: PlanetParam, number: IssueNumberParam },
      payload: StartAgentInWorktreeRequest,
      success: TaskCreated.pipe(HttpApiSchema.status(201)),
      error: [
        Problems.NotFound,
        Problems.Conflict,
        Problems.Validation,
        Problems.ServiceUnavailable,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Start an agent in an issue's worktree",
        description:
          "Starts the agent in a new shell of the issue's existing linked worktree on `branch`, never a new worktree, and sends it the kept prompt, or the issue's task, once it is idle and ready. A branch that is not a linked worktree of the issue is 404; a worktree with a live agent or a start that runs is 409.",
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Task starts',
      description:
        'Recover a task start whose agent did not get its first prompt, into the same worktree and agent.',
    }),
  );

// ---- Autopilot (spec 038) ----------------------------------------------------------------------

const ClockTime = Schema.String.annotate({
  description: "A time of day, HH:MM, in the server's local time.",
  examples: ['23:00'],
});

export const AutopilotSettings = Schema.Struct({
  enabled: Schema.Boolean.annotate({
    description: 'The Autopilot switch, for all planets.',
    examples: [true],
  }),
  start: ClockTime.annotate({ description: 'When the Autopilot window opens, HH:MM.' }),
  end: ClockTime.annotate({
    description: 'When it closes, HH:MM; a window may cross midnight.',
    examples: ['07:00'],
  }),
  budget: Schema.Int.annotate({
    description: 'The most missions Autopilot sends in one window, across all planets (0 to 50).',
    examples: [5],
  }),
}).annotate({
  identifier: 'AutopilotSettings',
  description: "The owner's settings of Autopilot.",
  examples: [{ enabled: true, start: '23:00', end: '07:00', budget: 5 }],
});

const TriageVerdict = Schema.Literals(['hop', 'full-flight', 'not-ready']).annotate({
  description:
    "hop (small, clear, testable), full-flight (needs the owner's grilling) or not-ready.",
  examples: ['hop'],
});

const AutopilotTriage = Schema.Struct({
  planet: Schema.String.annotate({ description: 'The planet.', examples: ['pocket-lens'] }),
  verdicts: Schema.Array(
    Schema.Struct({
      number: Schema.Int.annotate({ description: "The issue's number.", examples: [38] }),
      title: Schema.String.annotate({
        description: "The issue's title.",
        examples: ['The viewer shows 1/1 s'],
      }),
      url: Schema.String.annotate({
        description: "The issue's page on its forge.",
        examples: ['http://localhost:3000/o/r/issues/38'],
      }),
      verdict: TriageVerdict,
      reason: Schema.String.annotate({
        description: 'Why, in one line.',
        examples: ['One function and its test.'],
      }),
    }).annotate({ description: 'One verdict of the triage.' }),
  ).annotate({ description: 'The verdicts, by issue number.', examples: [[]] }),
  skipped: optional(Schema.String, {
    description: 'Why the triage of the planet was skipped.',
    examples: ['Pi is not set up: COMMS_BRAINSTORM_MODEL is not set.'],
  }),
}).annotate({ description: "A planet's triage in the window." });

const AutopilotNight = Schema.Struct({
  window: Schema.String.annotate({
    description: 'The window, by the date and time it opened (YYYY-MM-DDTHH:MM).',
    examples: ['2026-11-27T23:00'],
  }),
  triaged: Schema.Boolean.annotate({
    description: 'Whether the planets were triaged in this window.',
    examples: [true],
  }),
  triage: Schema.Array(AutopilotTriage).annotate({
    description: 'Each planet at autopilot and its triage.',
    examples: [[]],
  }),
  sent: Schema.Array(
    Schema.Struct({
      id: MissionParam,
      planet: Schema.String.annotate({ description: 'The planet.', examples: ['pocket-lens'] }),
      issue: Schema.Struct({
        number: Schema.Int.annotate({ description: "The issue's number.", examples: [38] }),
        title: Schema.String.annotate({ description: "The issue's title.", examples: ['Fix'] }),
        url: Schema.String.annotate({
          description: "The issue's page on its forge.",
          examples: ['http://localhost:3000/o/r/issues/38'],
        }),
      }).annotate({
        description: 'The issue it carries out.',
        examples: [{ number: 38, title: 'Fix', url: 'http://localhost:3000/o/r/issues/38' }],
      }),
      state: MissionStateSchema,
    }).annotate({ description: 'A mission Autopilot sent.' }),
  ).annotate({ description: 'The missions Autopilot sent, in order.', examples: [[]] }),
  stopped: optional(Schema.String, {
    description: 'Why Autopilot sends nothing more in this window.',
    examples: ['two missions in a row failed.'],
  }),
}).annotate({ description: 'The current or latest Autopilot window.' });

export const Autopilot = Schema.Struct({
  settings: AutopilotSettings,
  open: Schema.Boolean.annotate({
    description: 'Whether the time is inside the Autopilot window now.',
    examples: [false],
  }),
  planets: Schema.Array(Schema.String).annotate({
    description: 'The planets at autopilot in effect.',
    examples: [['pocket-lens']],
  }),
  night: optional(AutopilotNight, {
    description: 'The current or latest window; none before the first.',
    examples: [{ window: '2026-11-27T23:00', triaged: true, triage: [], sent: [] }],
  }),
}).annotate({
  identifier: 'Autopilot',
  description: 'Autopilot in Mission Control (spec 038).',
});

const autopilot = HttpApiGroup.make('autopilot')
  .add(
    HttpApiEndpoint.get('read', '/autopilot', {
      success: Autopilot,
      error: Problems.ServiceUnavailable,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Read Autopilot',
        description:
          'Its settings, whether the window is open, the planets at autopilot, and the current or latest window with its triage and the missions it sent (spec 038).',
      }),
    ),
    HttpApiEndpoint.put('updateSettings', '/autopilot/settings', {
      payload: AutopilotSettings,
      success: Autopilot,
      error: [Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Change the Autopilot settings',
        description:
          'Keeps the switch, the window (two different HH:MM times) and the budget (0 to 50).',
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Autopilot',
      description:
        "Mission Control choosing hops by itself inside the owner's Autopilot window (spec 038).",
    }),
  );

/** The comms API v1, shared by the server and the web app. */
const missionParam = { mission: MissionParam };

const missions = HttpApiGroup.make('missions')
  .add(
    HttpApiEndpoint.get('list', '/missions', {
      success: Missions,
      error: Problems.ServiceUnavailable,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Read Mission Control',
        description: 'The running mission, the mission queue and the mission log (spec 035).',
      }),
    ),
    HttpApiEndpoint.delete('remove', '/missions/:mission', {
      params: missionParam,
      success: HttpApiSchema.NoContent,
      error: [Problems.NotFound, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Remove a queued mission',
        description:
          'Takes a queued mission out of the mission queue; it leaves no trace in the log.',
      }),
    ),
    HttpApiEndpoint.put('reorder', '/missions/queue', {
      payload: ReorderMissionsRequest,
      success: HttpApiSchema.NoContent,
      error: [Problems.Conflict, Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Reorder the mission queue',
        description:
          'Puts the queued missions in the order given; missions sent later wait after them. An order that is not of exactly the queued missions, such as after one started, is 409.',
      }),
    ),
    HttpApiEndpoint.put('changeModel', '/missions/:mission/model', {
      params: missionParam,
      payload: ChangeMissionModelRequest,
      success: Mission,
      error: [
        Problems.NotFound,
        Problems.Conflict,
        Problems.Validation,
        Problems.ServiceUnavailable,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Change a queued mission's model",
        description:
          "Sets the model its agent starts on (spec 072); an empty model is Default, the missions default when its turn comes. A model not offered is 422; a mission that has started, or an owner's Deploy waiting in the mission queue, is 409 with why.",
      }),
    ),
    HttpApiEndpoint.post('abort', '/missions/:mission/abort', {
      params: missionParam,
      success: HttpApiSchema.NoContent,
      error: [Problems.NotFound, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Abort the running mission',
        description:
          'Stops its agent, keeps its branch and worktree, removes the in-progress label and says why on the issue.',
      }),
    ),
    HttpApiEndpoint.post('resume', '/missions/:mission/resume', {
      params: missionParam,
      success: HttpApiSchema.NoContent,
      error: [Problems.NotFound, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Resume a lost mission',
        description: 'Starts Claude again with its conversation, in the same worktree.',
      }),
    ),
    HttpApiEndpoint.post('deploy', '/missions/:mission/deploy', {
      params: missionParam,
      success: HttpApiSchema.NoContent,
      error: [Problems.NotFound, Problems.Conflict, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Deploy a mission that waits for the owner',
        description:
          "The planet's missions that wait for the owner join the mission queue together, to back up, release and deploy (spec 036). A planet that is no-go, not at missions or does not deploy is 409 with why, and the missions keep waiting (spec 037).",
      }),
    ),
    HttpApiEndpoint.post('resumePlanet', '/planets/:planet/resume', {
      params: { planet: PlanetParam },
      success: HttpApiSchema.NoContent,
      error: [Problems.Conflict, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Resume a paused planet',
        description:
          'Lifts the pause of the planet\'s latest failed deploy, and closes its fix issue with "Resumed by the owner." A planet that is not paused is 409 (spec 037).',
      }),
    ),
    HttpApiEndpoint.post('seen', '/missions/seen', {
      success: HttpApiSchema.NoContent,
      error: Problems.ServiceUnavailable,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Mark the mission log seen',
        description: 'No finished mission counts as new afterwards.',
      }),
    ),
    HttpApiEndpoint.post('outcome', '/agents/:agent/mission/outcome', {
      params: { agent: AgentParam },
      payload: MissionOutcomeRequest,
      success: HttpApiSchema.NoContent,
      error: [Problems.NotFound, Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Report a mission's outcome",
        description:
          "Called by the running mission's agent at its end; failed ends the mission as failed.",
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Missions',
      description: 'Issues an agent carries out on its own, one at a time (spec 035).',
    }),
  );

const SettingStatus = Schema.Literals(['set', 'not-set', 'unreadable']);

export const InstanceSettingView = Schema.Struct({
  key: Schema.String.annotate({ description: 'The setting.', examples: ['projectsFolder'] }),
  group: Schema.String.annotate({
    description:
      'Its group on the Settings screen: `access`, `machine`, `forge`, `flight-archive`, `logbook`, `brainstorm` or `voice`.',
    examples: ['forge'],
  }),
  kind: Schema.String.annotate({
    description:
      'How its value is checked: `text`, `port`, `http-url`, `database-url`, `path`, `login`, `choice`, `comma-list` or `space-list`.',
    examples: ['http-url'],
  }),
  choices: optional(Schema.Array(Schema.String), {
    description: 'The values of a `choice`.',
    examples: [['herdr', 'hc']],
  }),
  secret: Schema.Boolean.annotate({
    description: 'A secret: its value is never answered, only its status.',
    examples: [false],
  }),
  needsRestart: Schema.Boolean.annotate({
    description: 'A change takes effect only after a restart of the server.',
    examples: [false],
  }),
  envName: Schema.String.annotate({
    description: 'The environment name the one-time import read it from.',
    examples: ['COMMS_PROJECTS_ROOT'],
  }),
  value: optional(Schema.String, {
    description: 'The saved value of a setting that is no secret; none when it is not set.',
    examples: ['http://localhost:3000'],
  }),
  defaultValue: optional(Schema.String, {
    description: 'The value without a setting.',
    examples: ['4410'],
  }),
  status: optional(SettingStatus, {
    description: 'A secret only: `set`, `not-set`, or `unreadable` when it does not decrypt.',
    examples: ['set'],
  }),
}).annotate({ identifier: 'InstanceSettingView', description: 'One setting of the instance.' });

export const InstanceSettingsView = Schema.Struct({
  settings: Schema.Array(InstanceSettingView).annotate({
    description: 'Every setting, in the order of the Settings screen.',
    examples: [
      [
        {
          key: 'brainstormApiKey',
          group: 'brainstorm',
          kind: 'text',
          secret: true,
          needsRestart: false,
          envName: 'COMMS_BRAINSTORM_API_KEY',
          status: 'set',
        },
      ],
    ],
  }),
  restartNeeded: Schema.Boolean.annotate({
    description: 'A setting that needs a restart was changed since the server started.',
    examples: [false],
  }),
  canRestart: Schema.Boolean.annotate({
    description: 'The server runs under a service manager and can restart itself.',
    examples: [true],
  }),
  problem: optional(Schema.String, {
    description: 'Why a file of the settings folder does not read; its settings use the defaults.',
    examples: ['settings.json is not readable.'],
  }),
}).annotate({
  identifier: 'InstanceSettingsView',
  description: "The instance's settings (ADR 0028); never a secret's value.",
});

const SettingValue = Schema.NullOr(Schema.String.check(Schema.isMaxLength(2000)));

export const InstanceSettingsChangeRequest = Schema.Struct({
  values: Schema.optionalKey(
    Schema.Record(Schema.String, SettingValue).annotate({
      description: 'Settings that are no secrets: a value sets one, `null` removes it.',
      examples: [{ projectsFolder: '/Users/smotastic/Development/projects', speechModel: null }],
    }),
  ),
  secrets: Schema.optionalKey(
    Schema.Record(Schema.String, SettingValue).annotate({
      description: 'Secrets: a value replaces one, `null` removes it.',
      examples: [{ brainstormApiKey: '…' }],
    }),
  ),
}).annotate({
  identifier: 'InstanceSettingsChangeRequest',
  description: 'The settings to change; the others stay as they are.',
});

// --- The mission bot's tokens per forge host (spec 067) ---

const ForgeHostParam = Schema.String.check(Schema.isMaxLength(253)).annotate({
  description: 'A forge host name, such as `github.com` or `git.example.com`.',
  examples: ['github.com'],
});

export const MissionBotTokenView = Schema.Struct({
  host: Schema.String.annotate({
    description: 'The forge host the token is for.',
    examples: ['github.com'],
  }),
  status: SettingStatus.annotate({
    description: '`set`, `not-set`, or `unreadable` when it does not decrypt.',
    examples: ['set'],
  }),
}).annotate({
  identifier: 'MissionBotTokenView',
  description: "The mission bot's token of one forge host; never the token.",
});

export const MissionBotTokensView = Schema.Struct({
  hosts: Schema.Array(MissionBotTokenView).annotate({
    description: 'Every forge host with a mission bot token, sorted by name.',
    examples: [[{ host: 'localhost', status: 'set' }]],
  }),
}).annotate({
  identifier: 'MissionBotTokensView',
  description: "The mission bot's tokens per forge host (spec 067); never a token.",
});

export const MissionBotTokenRequest = Schema.Struct({
  token: Schema.String.check(Schema.isMaxLength(500)).annotate({
    description: "The mission bot's token for the host.",
    examples: ['…'],
  }),
}).annotate({
  identifier: 'MissionBotTokenRequest',
  description: "The mission bot's new token for a forge host.",
});

// --- The buddy tokens of pocket buddies (spec 070) ---

const BuddyTokenNameParam = Schema.String.check(Schema.isMaxLength(40)).annotate({
  description: 'The name of a buddy token, such as `m5-stopwatch`.',
  examples: ['m5-stopwatch'],
});

export const BuddyTokenView = Schema.Struct({
  name: Schema.String.annotate({
    description: 'The name the owner gave the token.',
    examples: ['m5-stopwatch'],
  }),
  status: Schema.Literals(['set', 'unreadable']).annotate({
    description: '`set`, or `unreadable` when it does not decrypt.',
    examples: ['set'],
  }),
}).annotate({ identifier: 'BuddyTokenView', description: 'A buddy token; never the token.' });

export const BuddyTokensView = Schema.Struct({
  names: Schema.Array(BuddyTokenView).annotate({
    description: 'Every buddy token, sorted by name.',
    examples: [[{ name: 'm5-stopwatch', status: 'set' }]],
  }),
}).annotate({
  identifier: 'BuddyTokensView',
  description: 'The buddy tokens a pocket buddy can send to the home listener (spec 070).',
});

export const BuddyTokenRequest = Schema.Struct({
  name: Schema.String.check(Schema.isMaxLength(100)).annotate({
    description: 'The name of the new token: 1 to 40 lowercase letters, digits or dashes.',
    examples: ['m5-stopwatch'],
  }),
}).annotate({ identifier: 'BuddyTokenRequest', description: 'A new buddy token by its name.' });

export const MadeBuddyToken = Schema.Struct({
  name: Schema.String.annotate({ description: 'The name of the token.', examples: ['m5'] }),
  token: Schema.String.annotate({
    description: 'The token, shown this once; the pocket buddy sends it as a bearer token.',
    examples: ['…'],
  }),
}).annotate({ identifier: 'MadeBuddyToken', description: 'A new buddy token, shown once.' });

// --- The tool tokens of outside agents' servers ---

const ToolTokenNameParam = Schema.String.check(Schema.isMaxLength(40)).annotate({
  description: 'The name of a tool token, such as `pocket-bridge`.',
  examples: ['pocket-bridge'],
});

export const ToolTokenView = Schema.Struct({
  name: Schema.String.annotate({
    description: 'The name the owner gave the token.',
    examples: ['pocket-bridge'],
  }),
  status: Schema.Literals(['set', 'unreadable']).annotate({
    description: '`set`, or `unreadable` when it does not decrypt.',
    examples: ['set'],
  }),
}).annotate({ identifier: 'ToolTokenView', description: 'A tool token; never the token.' });

export const ToolTokensView = Schema.Struct({
  names: Schema.Array(ToolTokenView).annotate({
    description: 'Every tool token, sorted by name.',
    examples: [[{ name: 'pocket-bridge', status: 'set' }]],
  }),
}).annotate({
  identifier: 'ToolTokensView',
  description:
    "The tool tokens an outside agent's server, such as pocket-bridge, can send to the MCP server at /mcp.",
});

export const ToolTokenRequest = Schema.Struct({
  name: Schema.String.check(Schema.isMaxLength(100)).annotate({
    description: 'The name of the new token: 1 to 40 lowercase letters, digits or dashes.',
    examples: ['pocket-bridge'],
  }),
}).annotate({ identifier: 'ToolTokenRequest', description: 'A new tool token by its name.' });

export const MadeToolToken = Schema.Struct({
  name: Schema.String.annotate({
    description: 'The name of the token.',
    examples: ['pocket-bridge'],
  }),
  token: Schema.String.annotate({
    description:
      "The token, shown this once; the outside agent's server sends it as a bearer token to /mcp.",
    examples: ['…'],
  }),
}).annotate({ identifier: 'MadeToolToken', description: 'A new tool token, shown once.' });

export const HomeListenerView = Schema.Struct({
  on: Schema.Boolean.annotate({
    description: 'Whether the home listener port is set; the server opens it after a restart.',
    examples: [true],
  }),
  port: Schema.optional(Schema.Int).annotate({
    description: 'The home listener port, when it is on.',
    examples: [4431],
  }),
  fingerprint: Schema.optional(Schema.String).annotate({
    description:
      "The SHA-256 fingerprint of the home listener's certificate, which the pocket buddy pins.",
    examples: ['AB:CD:…'],
  }),
}).annotate({
  identifier: 'HomeListenerView',
  description: 'The home listener for pocket buddies (spec 070, ADR 0032).',
});

export const LoginLink = Schema.Struct({
  url: Schema.String.annotate({
    description: 'A one-time link, valid for 10 minutes, for a browser on the machine itself.',
    examples: ['http://127.0.0.1:4410/login?token=…'],
  }),
}).annotate({ identifier: 'LoginLink', description: 'A login link (ADR 0029).' });

const access = HttpApiGroup.make('access')
  .add(
    HttpApiEndpoint.post('loginLink', '/access/login-links', {
      success: LoginLink,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Make a login link',
        description:
          'A one-time link that lets a browser on the machine itself use the app without Tailscale; `pocket-comms open` asks for one with the local access token.',
      }),
    ),
  )
  .middleware(OwnerAccess)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Access',
      description: 'Login links for the machine itself (ADR 0029).',
    }),
  );

const settings = HttpApiGroup.make('settings')
  .add(
    HttpApiEndpoint.get('read', '/settings', {
      success: InstanceSettingsView,
      error: Problems.ServiceUnavailable,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Read the instance's settings",
        description:
          'Every setting with its value or default, and for a secret only whether it is set (ADR 0028).',
      }),
    ),
    HttpApiEndpoint.patch('change', '/settings', {
      payload: InstanceSettingsChangeRequest,
      success: InstanceSettingsView,
      error: [Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Change the instance's settings",
        description:
          'Checks each value and keeps the change; most settings apply at once, the others after a restart. `422` names each setting that fails its check; nothing is kept then. `503` when the settings folder cannot be written.',
      }),
    ),
    HttpApiEndpoint.get('botTokens', '/settings/mission-bot-tokens', {
      success: MissionBotTokensView,
      error: Problems.ServiceUnavailable,
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List the mission bot's tokens",
        description:
          'Each forge host with a mission bot token, with whether its token is set; never a token (spec 067).',
      }),
    ),
    HttpApiEndpoint.put('replaceBotToken', '/settings/mission-bot-tokens/:host', {
      params: { host: ForgeHostParam },
      payload: MissionBotTokenRequest,
      success: MissionBotTokensView,
      error: [Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Replace the mission bot's token of a host",
        description:
          'Keeps the token sealed in the settings folder and answers the list. `422` names the host or the token that fails its check. `503` when the settings folder cannot be written.',
      }),
    ),
    HttpApiEndpoint.delete('removeBotToken', '/settings/mission-bot-tokens/:host', {
      params: { host: ForgeHostParam },
      success: MissionBotTokensView,
      error: [Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Remove the mission bot's token of a host",
        description:
          'Removes the token and answers the list; a host without a token stays as it is. `422` when the host is not a host name. `503` when the settings folder cannot be written.',
      }),
    ),
    HttpApiEndpoint.get('homeListener', '/settings/home-listener', {
      success: HomeListenerView,
      error: Problems.ServiceUnavailable,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Read the home listener',
        description:
          'Whether the home listener is on, with its port and the fingerprint of its certificate, made the first time it is asked for. `503` when the certificate cannot be made.',
      }),
    ),
    HttpApiEndpoint.get('buddyTokens', '/settings/buddy-tokens', {
      success: BuddyTokensView,
      error: Problems.ServiceUnavailable,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'List the buddy tokens',
        description: 'Each buddy token by its name and status; never a token (spec 070).',
      }),
    ),
    HttpApiEndpoint.post('makeBuddyToken', '/settings/buddy-tokens', {
      payload: BuddyTokenRequest,
      success: MadeBuddyToken.pipe(HttpApiSchema.status(201)),
      error: [Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Make a buddy token',
        description:
          'Makes a token for a pocket buddy, keeps it sealed in the settings folder and answers it this once. `422` when the name fails its check or is in use. `503` when the settings folder cannot be written.',
      }),
    ),
    HttpApiEndpoint.delete('revokeBuddyToken', '/settings/buddy-tokens/:name', {
      params: { name: BuddyTokenNameParam },
      success: BuddyTokensView,
      error: [Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Revoke a buddy token',
        description:
          'Removes the token, so the home listener refuses it at once, and answers the list. `422` when the name fails its check. `503` when the settings folder cannot be written.',
      }),
    ),
    HttpApiEndpoint.get('toolTokens', '/settings/tool-tokens', {
      success: ToolTokensView,
      error: Problems.ServiceUnavailable,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'List the tool tokens',
        description: 'Each tool token by its name and status; never a token.',
      }),
    ),
    HttpApiEndpoint.post('makeToolToken', '/settings/tool-tokens', {
      payload: ToolTokenRequest,
      success: MadeToolToken.pipe(HttpApiSchema.status(201)),
      error: [Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Make a tool token',
        description:
          "Makes a token for an outside agent's server, keeps it sealed in the settings folder and answers it this once. `422` when the name fails its check or is in use. `503` when the settings folder cannot be written.",
      }),
    ),
    HttpApiEndpoint.delete('revokeToolToken', '/settings/tool-tokens/:name', {
      params: { name: ToolTokenNameParam },
      success: ToolTokensView,
      error: [Problems.Validation, Problems.ServiceUnavailable],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Revoke a tool token',
        description:
          'Removes the token, so the MCP server refuses it at once, and answers the list. `422` when the name fails its check. `503` when the settings folder cannot be written.',
      }),
    ),
    HttpApiEndpoint.post('restart', '/settings/restart', {
      success: HttpApiSchema.NoContent,
      error: Problems.Conflict,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Restart the server',
        description:
          'Ends the server after the answer; its service manager starts it again. `409` when no service manager runs it.',
      }),
    ),
  )
  .middleware(OwnerAccess)
  .middleware(ValidationMiddleware)
  .prefix('/api/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Settings',
      description: "The instance's settings, set in the app and kept in the settings folder.",
    }),
  );

// --- The home listener for pocket buddies (spec 070, ADR 0032) ---

/** The bearer token a request to the home listener carries; the handler checks it. */
export class BuddyToken extends Context.Service<BuddyToken, Redacted.Redacted<string>>()(
  'comms/contract/BuddyToken',
) {}

/** Reads the buddy token of a request to the home listener. */
export class BuddyAccess extends HttpApiMiddleware.Service<BuddyAccess, { provides: BuddyToken }>()(
  'comms/contract/BuddyAccess',
  { error: Problems.Unauthorized, security: { buddyToken: HttpApiSecurity.bearer } },
) {}

const VoiceMessageIdParam = Schema.String.check(Schema.isMaxLength(36)).annotate({
  description: 'The id the pocket buddy gave the voice message: a UUID.',
  examples: ['0b6e2f4a-9c1d-4e8b-a7f3-2d5c6b1a9e00'],
});

export const VoiceMessageUpload = Schema.Uint8Array.pipe(
  HttpApiSchema.asUint8Array({ contentType: 'audio/wav' }),
).annotate({
  identifier: 'VoiceMessageUpload',
  description: 'One voice message as WAV, at most 2 minutes of 16 kHz 16-bit mono.',
  examples: [],
});

export const VoiceMessageDelivered = Schema.Struct({
  delivered: Schema.Literal(true).annotate({
    description: 'The voice message is in the brainstorm, now or from an earlier delivery.',
    examples: [true],
  }),
}).annotate({
  identifier: 'VoiceMessageDelivered',
  description: 'A delivered voice message.',
});

const FirmwareBoardParam = Schema.String.annotate({
  description: "The pocket buddy's board. Only `m5-stopwatch` has release firmware.",
  examples: ['m5-stopwatch'],
});

const FirmwareVersionParam = Schema.String.annotate({
  description: 'The version of the release firmware, as `X.Y.Z`.',
  examples: ['0.1.3'],
});

export const FirmwareLatest = Schema.Struct({
  version: Schema.String.annotate({
    description: 'The version of the newest release firmware, as `X.Y.Z`.',
    examples: ['0.1.3'],
  }),
  size: Schema.Int.annotate({
    description: 'The size of the release firmware in bytes.',
    examples: [1434144],
  }),
  sha256: Schema.String.annotate({
    description: 'The SHA-256 of its bytes, as 64 lowercase hex characters.',
    examples: ['7875786e26c38af3d669ffaa2d1a70983d7f40e82c587314b01e40995e6d8d37'],
  }),
}).annotate({
  identifier: 'FirmwareLatest',
  description: "The newest release firmware of a pocket buddy's board (spec 071).",
});

export const FirmwareBytes = Schema.Uint8Array.pipe(
  HttpApiSchema.asUint8Array({ contentType: 'application/octet-stream' }),
).annotate({
  identifier: 'FirmwareBytes',
  description: 'One release firmware as its raw bytes, at most 3 MB.',
  examples: [],
});

const firmwareErrors = [
  Problems.Unauthorized,
  Problems.Forbidden,
  Problems.NotFound,
  Problems.ServiceUnavailable,
];

const home = HttpApiGroup.make('home')
  .add(
    HttpApiEndpoint.get('latestFirmware', '/firmware/:board/latest', {
      params: { board: FirmwareBoardParam },
      success: FirmwareLatest,
      error: firmwareErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Read the newest release firmware',
        description:
          "The home listener only (ADR 0032). Names the newest release firmware of the board: the highest version `X.Y.Z` among the releases of the board's planet that are no draft and no pre-release and have the firmware asset. `size` and `sha256` are those of the bytes the version's route answers. `401` without a valid buddy token; `403` on the main server, which lets in only the owner. `404` for an unknown board or when there is no release firmware. `503` with `Retry-After` when Gitea does not answer; ask again later.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get('firmware', '/firmware/:board/:version', {
      params: { board: FirmwareBoardParam, version: FirmwareVersionParam },
      success: FirmwareBytes,
      error: firmwareErrors,
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Download a release firmware',
        description:
          "The home listener only (ADR 0032). Answers the bytes of one version's release firmware with their `Content-Length` and without chunked encoding. `401` without a valid buddy token; `403` on the main server, which lets in only the owner. `404` for an unknown board, a version that is not `X.Y.Z` or a version without release firmware. `503` with `Retry-After` when Gitea does not answer; ask again later.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.put('deliverVoiceMessage', '/voice-messages/:id', {
      params: { id: VoiceMessageIdParam },
      payload: VoiceMessageUpload,
      success: VoiceMessageDelivered.pipe(HttpApiSchema.status(201)),
      error: [
        Problems.Unauthorized,
        Problems.Forbidden,
        Problems.Validation,
        Problems.PayloadTooLarge,
        Problems.ServiceUnavailable,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: 'Deliver a voice message',
        description:
          'The home listener only (ADR 0032). Makes the transcription and sends it to the brainstorm, once per id: a delivered id is answered `201` again without sending it twice. `401` without a valid buddy token; `403` on the main server, which lets in only the owner. `413` for a voice message over 2 minutes, and `422` for one that is not a 16 kHz 16-bit mono WAV with sound; do not send it again. `503` with `Retry-After` when the speech service or the brainstorm cannot take it now; send it again later.',
      }),
    ),
  )
  .middleware(BuddyAccess)
  .middleware(ValidationMiddleware)
  .prefix('/home/v1')
  .annotateMerge(
    OpenApi.annotations({
      title: 'Home listener',
      description:
        'Pocket buddies deliver voice messages on the home listener (spec 070) and get their release firmware from it (spec 071).',
    }),
  );

/** The home listener's API: only the `home` group (ADR 0032). */
export const HomeApi = HttpApi.make('home')
  .add(home)
  .annotate(HttpApi.ParseOptions, { errors: 'all' })
  .annotate(HttpApi.PayloadParseOptions, { errors: 'all', onExcessProperty: 'error' })
  .annotateMerge(
    OpenApi.annotations({
      title: 'pocket-comms home listener',
      version: '1',
      description:
        'Where pocket buddies on the home network deliver voice messages and get their release firmware.',
      transform: (spec) => liftParameterDocs(spec),
    }),
  );

export type HomeApi = typeof HomeApi;

export const CommsApi = HttpApi.make('comms')
  .add(group)
  .add(planets)
  .add(tasks)
  .add(issues)
  .add(brainstorm)
  .add(images)
  .add(activity)
  .add(push)
  .add(quickReplies)
  .add(speech)
  .add(pullRequests)
  .add(currentWork)
  .add(missions)
  .add(taskStarts)
  .add(autopilot)
  .add(flightArchive)
  .add(alerts)
  .add(todos)
  .add(memory)
  .add(logbook)
  .add(models)
  .add(usage)
  .add(settings)
  .add(access)
  .add(home)
  .annotate(HttpApi.ParseOptions, { errors: 'all' })
  // A body field the contract does not declare fails instead of being dropped. A slot annotation
  // replaces `ParseOptions`, so it repeats `errors`.
  .annotate(HttpApi.PayloadParseOptions, { errors: 'all', onExcessProperty: 'error' })
  .annotateMerge(
    OpenApi.annotations({
      title: 'pocket-comms API',
      version: '1',
      description: "Read and drive the owner's Herdr coding agents from the phone.",
      transform: (spec) => liftParameterDocs(spec),
    }),
  );

export type CommsApi = typeof CommsApi;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Effect writes a parameter's description and examples into its schema only; OpenAPI tools show
 * the ones on the parameter itself, so the document carries them there as well.
 */
export const liftParameterDocs = (spec: Record<string, unknown>): Record<string, unknown> => {
  const paths = isRecord(spec['paths']) ? spec['paths'] : {};
  for (const item of Object.values(paths)) {
    if (!isRecord(item)) continue;
    for (const operation of Object.values(item)) {
      const parameters = isRecord(operation) ? operation['parameters'] : undefined;
      if (!Array.isArray(parameters)) continue;
      for (const parameter of parameters) {
        if (!isRecord(parameter) || !isRecord(parameter['schema'])) continue;
        const { description, examples } = parameter['schema'];
        if (parameter['description'] === undefined && typeof description === 'string') {
          parameter['description'] = description;
        }
        if (parameter['example'] === undefined && Array.isArray(examples)) {
          parameter['example'] = examples[0];
        }
      }
    }
  }
  return spec;
};
