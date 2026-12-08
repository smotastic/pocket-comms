import type { CreateTaskRequest, ModelSettings, TaskCreated } from '@pocket-comms/comms-contract';

// The New task dialog's form (spec 065, requirements 4 to 9), as the web app's New task sheet.

export type AgentChoice = 'claude' | 'pi' | 'none';

export interface NewTaskForm {
  readonly task: string;
  /** The branch the owner typed; until then it follows the task. */
  readonly branch: string | undefined;
  readonly agent: AgentChoice;
  /** A model of the agent's kind; empty is Default. */
  readonly model: string;
}

export const EMPTY_FORM: NewTaskForm = { task: '', branch: undefined, agent: 'claude', model: '' };

export const AGENT_CHOICES: ReadonlyArray<{ readonly id: AgentChoice; readonly label: string }> = [
  { id: 'claude', label: 'Claude' },
  { id: 'pi', label: 'Pi' },
  { id: 'none', label: 'No agent' },
];

const MAX_SUGGESTED_DESCRIPTION = 40;

/**
 * The web app's branch for a task (apps/comms-web `branch.ts`, spec 005 requirement 6): `fix/` and
 * the title without its first word when that word is "fix" or "bug", else `feat/` and the whole
 * title, in lower-case ASCII kebab case, cut at a word. The mod cannot import the web app.
 */
export const suggestBranch = (task: string): string => {
  const title = task.trim().split('\n', 1)[0] ?? '';
  const words = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((word) => word !== '');
  const fix = words[0] === 'fix' || words[0] === 'bug';
  const rest = fix ? words.slice(1) : words;
  let description = '';
  for (const word of rest) {
    const longer = description === '' ? word : `${description}-${word}`;
    if (longer.length > MAX_SUGGESTED_DESCRIPTION) break;
    description = longer;
  }
  if (description === '' && rest[0] !== undefined) {
    description = rest[0].slice(0, MAX_SUGGESTED_DESCRIPTION);
  }
  return `${fix ? 'fix' : 'feat'}/${description}`;
};

export const withTask = (form: NewTaskForm, task: string): NewTaskForm => ({ ...form, task });

export const withBranch = (form: NewTaskForm, branch: string): NewTaskForm => ({
  ...form,
  branch,
});

/** Another agent offers other models, so the model goes back to Default. */
export const withAgent = (form: NewTaskForm, agent: AgentChoice): NewTaskForm => ({
  ...form,
  agent,
  model: '',
});

export const branchOf = (form: NewTaskForm): string =>
  form.branch ?? (form.task.trim() === '' ? '' : suggestBranch(form.task));

export const canCreate = (form: NewTaskForm): boolean =>
  form.task.trim() !== '' && branchOf(form).trim() !== '';

export type NewTaskRequest = typeof CreateTaskRequest.Type;

export const requestOf = (planet: string, form: NewTaskForm): NewTaskRequest => ({
  planet,
  task: form.task.trim(),
  branch: branchOf(form).trim(),
  ...(form.agent === 'none'
    ? {}
    : {
        agent: form.model === '' ? { kind: form.agent } : { kind: form.agent, model: form.model },
      }),
});

type Settings = Pick<typeof ModelSettings.Type, 'claude' | 'pi'>;

export interface ModelOption {
  readonly id: string;
  readonly label: string;
}

/** Default, with the Settings default it stands for, then the models of the agent's kind. */
export const modelOptions = (
  settings: Settings | undefined,
  agent: AgentChoice,
): ReadonlyArray<ModelOption> => {
  if (agent === 'none') return [];
  const choice = settings?.[agent];
  const standsFor =
    choice?.default === undefined
      ? undefined
      : (choice.choices.find((option) => option.id === choice.default)?.label ?? choice.default);
  return [
    { id: '', label: standsFor === undefined ? 'Default' : `Default · ${standsFor}` },
    ...(choice?.choices ?? []).map((option) => ({ id: option.id, label: option.label })),
  ];
};

/** The "What happens" lines under the fields. */
export const whatHappens = (
  planet: string,
  form: NewTaskForm,
  settings: Settings | undefined,
): ReadonlyArray<string> => {
  const branch = branchOf(form).trim();
  const model =
    modelOptions(settings, form.agent).find((option) => option.id === form.model)?.label ??
    form.model;
  return [
    branch === '' ? 'Type a task or a branch.' : `Branch ${branch} from the default branch.`,
    `A new worktree of ${planet}, shown as a space in Herdr.`,
    form.agent === 'none'
      ? 'No agent starts.'
      : `${form.agent === 'pi' ? 'Pi' : 'Claude'} on ${model} gets the whole task as its first prompt.`,
  ];
};

/** The result after Create: the branch, the worktree and what the agent did. */
export const resultLines = (created: typeof TaskCreated.Type): ReadonlyArray<string> => {
  const agent = created.agent;
  return [
    `Branch ${created.branch}`,
    `Worktree ${created.path}`,
    ...(agent === undefined
      ? []
      : [
          agent.note ??
            (agent.started && agent.prompted
              ? 'The agent started and got the task.'
              : agent.started
                ? 'The agent started but did not get the task.'
                : 'The agent did not start.'),
        ]),
  ];
};

/**
 * The Herdr space of a new task: the workspace's id, the same id on another machine (a Herdr
 * window on the Mac shows the server's spaces as `<machine>/<id>`), or the space whose folder is
 * the worktree.
 */
export const spaceFor = (
  spaces: ReadonlyArray<{ readonly id: string; readonly folder: string }>,
  created: { readonly workspace: string; readonly path: string },
): string | undefined =>
  (
    spaces.find((space) => space.id === created.workspace) ??
    spaces.find((space) => space.id.endsWith(`/${created.workspace}`)) ??
    spaces.find((space) => space.folder === created.path)
  )?.id;

/** The fields the dialog draws, by the field names a refusal may use for them. */
const SHOWN_FIELDS: Readonly<Record<string, string>> = {
  task: 'task',
  branch: 'branch',
  agent: 'agent',
  'agent.kind': 'agent',
  model: 'model',
  'agent.model': 'model',
};

/**
 * The refused fields under the field they name (requirement 7); a field the dialog does not draw,
 * such as the planet, goes above the fields with the other failures.
 */
export const placeFields = (
  fields: Readonly<Record<string, string>>,
): { readonly shown: Readonly<Record<string, string>>; readonly rest: ReadonlyArray<string> } => {
  const shown: Record<string, string> = {};
  const rest: Array<string> = [];
  for (const [name, message] of Object.entries(fields)) {
    const place = SHOWN_FIELDS[name];
    if (place === undefined) rest.push(message);
    else shown[place] ??= message;
  }
  return { shown, rest };
};
