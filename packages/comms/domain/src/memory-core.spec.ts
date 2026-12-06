import { describe, expect, it } from '@effect/vitest';
import {
  applyAlerts,
  otherFirings,
  entryOfPath,
  noteTitle,
  todoGroups,
  todoStateOf,
  wikiLinkIds,
  type Note,
  investigationBranch,
  noteMatches,
  parseNoteInput,
  renderNote,
  investigationTask,
  MEMORY_CORE_README,
  openTodos,
  parseEntry,
  renderTodo,
  todoIdFor,
  todoNotification,
  withDiagnosis,
  type AlertFiring,
  type Todo,
} from './memory-core.js';
import { MAX_BRANCH_LENGTH, MAX_TASK_LENGTH, parseBranch } from './task.js';
import * as Result from 'effect/Result';

const todo = (overrides: Partial<Todo> = {}): Todo => ({
  id: '2026-12-05-vm-disk-filling',
  kind: 'todo',
  created: '2026-12-05T08:14:30.000Z',
  tags: ['alert', 'pocket-cloud'],
  status: 'open',
  source: 'alert',
  planet: 'pocket-cloud',
  alert: { fingerprint: '3f9a', startsAt: '2026-12-05T08:14:00Z' },
  resolved: undefined,
  agent: undefined,
  from: undefined,
  title: 'Colima VM disk / is 84 % full',
  labels: { alertname: 'VmDiskFilling', severity: 'warning', mountpoint: '/' },
  description: 'Check `docker system df`.\n\nThen prune.',
  links: [{ label: 'Source', url: 'http://localhost:9090/graph?g0.expr=up' }],
  diagnosis: undefined,
  ...overrides,
});

const firing = (overrides: Partial<AlertFiring> = {}): AlertFiring => ({
  status: 'firing',
  fingerprint: '3f9a',
  startsAt: '2026-12-05T08:14:00Z',
  endsAt: undefined,
  labels: { alertname: 'VmDiskFilling', severity: 'warning', mountpoint: '/' },
  annotations: {
    summary: 'Colima VM disk / is 84 % full',
    description: 'Check `docker system df`.\n\nThen prune.',
  },
  generatorURL: 'http://localhost:9090/graph?g0.expr=up',
  dashboardURL: undefined,
  panelURL: undefined,
  ...overrides,
});

const context = {
  planets: new Set(['pocket-cloud', 'pocket-home']),
  now: '2026-12-05T08:14:30.000Z',
};

describe('the entry file format', () => {
  it('reads back what it writes', () => {
    const written = todo({
      agent: { branch: 'chore/investigate-2026-12-05-vm-disk-filling', agent: 'chore-investigate' },
      resolved: '2026-12-05T09:00:00Z',
      diagnosis: 'The build cache grew.\n\n## Next steps\n\n- prune',
    });
    expect(parseEntry(renderTodo(written))).toEqual(written);
  });

  it('reads back a to-do without optional fields', () => {
    expect(parseEntry(renderTodo(todo()))).toEqual(todo());
  });

  it('writes the base frontmatter first and the body for people', () => {
    const text = renderTodo(todo());
    expect(text.startsWith('---\nid: "2026-12-05-vm-disk-filling"\nkind: "todo"\n')).toBe(true);
    expect(text).toContain('\n# Colima VM disk / is 84 % full\n');
    expect(text).toContain('\n## Labels\n\n- alertname: VmDiskFilling\n');
    expect(text).toContain('\n## Links\n\n- [Source](<http://localhost:9090/graph?g0.expr=up>)\n');
    expect(text).not.toContain('## Diagnosis');
  });

  it('takes plain YAML values an editor wrote', () => {
    const edited = renderTodo(todo()).replace('status: "open"', 'status: done');
    expect(parseEntry(edited)).toMatchObject({ status: 'done' });
  });

  it('skips a file it cannot read', () => {
    expect(parseEntry('# Just a title')).toBeUndefined();
    expect(
      parseEntry(renderTodo(todo()).replace('kind: "todo"', 'kind: "recipe"')),
    ).toBeUndefined();
    expect(
      parseEntry(renderTodo(todo()).replace('status: "open"', 'status: "later"')),
    ).toBeUndefined();
    expect(parseEntry(renderTodo(todo()).replace(/^alert: .*$/mu, 'alert: 3'))).toBeUndefined();
  });

  it('reads a note as a note, which the to-do screens skip', () => {
    const note =
      '---\nid: "colima"\nkind: "note"\ncreated: "2026-12-05"\ntags: []\n---\n# Colima\n';
    const entry = parseEntry(note);
    expect(entry).toMatchObject({ kind: 'note', id: 'colima' });
    expect(openTodos(entry === undefined ? [] : [entry])).toEqual([]);
  });
});

describe('the entry file format, against hostile content', () => {
  it('keeps a description and a diagnosis with headings of their own', () => {
    const written = todo({
      description: 'Intro\n\n## Labels\n\n- fake: x\n\n## Diagnosis\n\nNot one.',
      diagnosis: 'Cause.\n\n## Labels\n\n## Links\n\nMore.',
    });
    expect(parseEntry(renderTodo(written))).toEqual(written);
  });

  it('never reads a diagnosis from a label', () => {
    const forged = todo({ labels: { 'x\n## Diagnosis\nfake': 'y' } });
    expect(renderTodo(forged)).not.toContain('\n## Diagnosis\n');
  });

  it('skips an id that is not a safe file name, or not the file name', () => {
    const named = (id: string) =>
      renderTodo(todo()).replace(/^id: .*$/mu, `id: ${JSON.stringify(id)}`);
    expect(parseEntry(named('../../x'))).toBeUndefined();
    expect(parseEntry(named('.hidden'))).toBeUndefined();
    expect(parseEntry(named('a/b'))).toBeUndefined();
    expect(parseEntry(renderTodo(todo()), 'other-file')).toBeUndefined();
    expect(parseEntry(renderTodo(todo()), '2026-12-05-vm-disk-filling')).toEqual(todo());
  });
});

describe('todoIdFor', () => {
  it('is the start date and the alert name as kebab case', () => {
    expect(todoIdFor('VmDiskFilling', '2026-12-05T08:14:00Z', new Set())).toBe(
      '2026-12-05-vm-disk-filling',
    );
    expect(todoIdFor('ingestor_stalled now!', '2026-12-05T08:14:00Z', new Set())).toBe(
      '2026-12-05-ingestor-stalled-now',
    );
  });

  it('numbers an id that is taken', () => {
    const taken = new Set(['2026-12-05-vm-disk-filling', '2026-12-05-vm-disk-filling-2']);
    expect(todoIdFor('VmDiskFilling', '2026-12-05T08:14:00Z', taken)).toBe(
      '2026-12-05-vm-disk-filling-3',
    );
  });

  it('keeps the investigation branch valid and within the limit', () => {
    const id = todoIdFor('A'.repeat(200), '2026-12-05T08:14:00Z', new Set());
    const branch = investigationBranch(id);
    expect(branch.length).toBeLessThanOrEqual(MAX_BRANCH_LENGTH);
    expect(Result.isSuccess(parseBranch(branch))).toBe(true);
  });

  it('names an alert without a usable name', () => {
    expect(todoIdFor('!!!', '2026-12-05T08:14:00Z', new Set())).toBe('2026-12-05-alert');
  });
});

describe('applyAlerts', () => {
  it('creates an open to-do for a new firing', () => {
    const change = applyAlerts([], [firing()], context);
    expect(change.created).toEqual([todo()]);
    expect(change.writes).toEqual([todo()]);
  });

  it('updates the to-do of a repeated firing and creates none', () => {
    const repeated = firing({
      annotations: { summary: 'Colima VM disk / is 88 % full', description: 'Prune now.' },
    });
    const change = applyAlerts([todo()], [repeated], context);
    expect(change.created).toEqual([]);
    expect(change.writes).toEqual([
      todo({ title: 'Colima VM disk / is 88 % full', description: 'Prune now.' }),
    ]);
  });

  it('writes nothing when a repeat changes nothing', () => {
    expect(applyAlerts([todo()], [firing()], context).writes).toEqual([]);
  });

  it('keeps a to-do the owner marked done', () => {
    const change = applyAlerts([todo({ status: 'done' })], [firing()], context);
    expect(change.created).toEqual([]);
    expect(change.writes).toEqual([]);
  });

  it('closes a to-do whose alert resolved before an investigation', () => {
    const resolved = firing({ status: 'resolved', endsAt: '2026-12-05T09:00:00Z' });
    const change = applyAlerts([todo()], [resolved], context);
    expect(change.writes).toEqual([todo({ status: 'done', resolved: '2026-12-05T09:00:00Z' })]);
  });

  it('marks a to-do with an investigation resolved and keeps it open', () => {
    const investigated = todo({ agent: { branch: 'chore/investigate-x', agent: 'x' } });
    const resolved = firing({ status: 'resolved', endsAt: '2026-12-05T09:00:00Z' });
    const change = applyAlerts([investigated], [resolved], context);
    expect(change.writes).toEqual([{ ...investigated, resolved: '2026-12-05T09:00:00Z' }]);
  });

  it('ignores a resolved alert without a to-do', () => {
    const change = applyAlerts([], [firing({ status: 'resolved' })], context);
    expect(change).toEqual({ writes: [], created: [] });
  });

  it('runs on the planet the alert names, else on pocket-cloud', () => {
    const named = firing({ labels: { alertname: 'IngestorStalled', planet: 'pocket-home' } });
    const unknown = firing({
      fingerprint: 'b',
      labels: { alertname: 'Other', planet: 'nowhere' },
    });
    const change = applyAlerts([], [named, unknown], context);
    expect(change.created.map((each) => each.planet)).toEqual(['pocket-home', 'pocket-cloud']);
  });

  it('makes one to-do per firing, with distinct ids', () => {
    const second = firing({ fingerprint: 'other', labels: { alertname: 'VmDiskFilling' } });
    const change = applyAlerts([todo()], [firing(), second], context);
    expect(change.created.map((each) => each.id)).toEqual(['2026-12-05-vm-disk-filling-2']);
  });

  it('collects the links of the alert, Grafana and URL annotations once each', () => {
    const grafana = firing({
      dashboardURL: 'http://grafana/d/1',
      panelURL: 'http://grafana/d/1?viewPanel=2',
      annotations: {
        summary: 'S',
        runbook_url: 'https://runbooks/disk',
        note: 'not a link',
        again: 'http://localhost:9090/graph?g0.expr=up',
      },
    });
    expect(applyAlerts([], [grafana], context).created[0]?.links).toEqual([
      { label: 'Source', url: 'http://localhost:9090/graph?g0.expr=up' },
      { label: 'Dashboard', url: 'http://grafana/d/1' },
      { label: 'Panel', url: 'http://grafana/d/1?viewPanel=2' },
      { label: 'runbook_url', url: 'https://runbooks/disk' },
    ]);
  });

  it('titles an alert by its name when it has no summary', () => {
    const bare = firing({ annotations: {} });
    expect(applyAlerts([], [bare], context).created[0]).toMatchObject({
      title: 'VmDiskFilling',
      description: '',
    });
  });
});

describe('applyAlerts, against odd alerts', () => {
  it('never takes the id of a file it could not read', () => {
    const change = applyAlerts([], [firing()], {
      ...context,
      taken: new Set(['2026-12-05-vm-disk-filling']),
    });
    expect(change.created[0]?.id).toBe('2026-12-05-vm-disk-filling-2');
  });

  it('drops label names Prometheus would not allow and cuts long values', () => {
    const odd = firing({
      labels: { alertname: 'A', 'bad key': 'x', 'x\ny': 'z', long: 'v'.repeat(2_000) },
    });
    const labels = applyAlerts([], [odd], context).created[0]?.labels ?? {};
    expect(Object.keys(labels)).toEqual(['alertname', 'long']);
    expect(labels['long']?.length).toBeLessThanOrEqual(500);
  });

  it('keeps labels in another order as the same content', () => {
    const reordered = firing({
      labels: { mountpoint: '/', severity: 'warning', alertname: 'VmDiskFilling' },
    });
    expect(applyAlerts([todo()], [reordered], context).writes).toEqual([]);
  });

  it('writes nothing when an investigated to-do resolves again at the same time', () => {
    const investigated = todo({
      agent: { branch: 'b', agent: 'a' },
      resolved: '2026-12-05T09:00:00Z',
    });
    const resolved = firing({ status: 'resolved', endsAt: '2026-12-05T09:00:00Z' });
    expect(applyAlerts([investigated], [resolved], context).writes).toEqual([]);
  });

  it('fits the first prompt even with many long labels', () => {
    const labels = Object.fromEntries(
      Array.from({ length: 60 }, (_, index) => [`l${String(index)}`, 'v'.repeat(800)]),
    );
    const created = applyAlerts([], [firing({ labels: { alertname: 'A', ...labels } })], context)
      .created[0];
    expect(created).toBeDefined();
    if (created !== undefined) {
      const task = investigationTask({ ...created, description: 'd'.repeat(20_000) });
      expect(task.length).toBeLessThanOrEqual(MAX_TASK_LENGTH);
    }
  });
});

describe('openTodos', () => {
  it('lists the open to-dos, newest first', () => {
    const older = todo({ id: 'a', created: '2026-12-04T00:00:00Z' });
    const newer = todo({ id: 'b', created: '2026-12-05T00:00:00Z' });
    const done = todo({ id: 'c', status: 'done' });
    expect(openTodos([older, done, newer]).map((each) => each.id)).toEqual(['b', 'a']);
  });
});

describe('withDiagnosis', () => {
  it('replaces an earlier diagnosis', () => {
    expect(withDiagnosis(todo({ diagnosis: 'old' }), '  new  \n')).toEqual(
      todo({ diagnosis: 'new' }),
    );
  });
});

describe('investigationTask', () => {
  it('holds the alert, the to-do and the rules', () => {
    const task = investigationTask(todo());
    expect(task.split('\n')[0]).toBe('Investigate: Colima VM disk / is 84 % full');
    expect(task).toContain('2026-12-05-vm-disk-filling');
    expect(task).toContain('Diagnose only');
    expect(task).toContain('Ask the owner before any change');
    expect(task).toContain('comms-memory-core');
    expect(task).toContain('/api/v1/memory/todos/2026-12-05-vm-disk-filling/diagnosis');
    expect(task).toContain('- severity: warning');
    expect(task).toContain('Check `docker system df`.');
    expect(task).toContain('2026-12-05T08:14:00Z');
    expect(task).toContain('http://localhost:9090/graph?g0.expr=up');
  });

  it('fits a new task', () => {
    const long = investigationTask(todo({ description: 'x'.repeat(30_000) }));
    expect(long.length).toBeLessThanOrEqual(MAX_TASK_LENGTH);
    expect(long).toContain('comms-memory-core');
  });
});

describe('todoNotification', () => {
  it('opens the to-do', () => {
    expect(todoNotification(todo())).toEqual({
      title: 'Colima VM disk / is 84 % full',
      body: 'Alert on pocket-cloud',
      tag: 'todo:2026-12-05-vm-disk-filling',
      url: '/todos/2026-12-05-vm-disk-filling?from=push',
    });
  });
});

describe('MEMORY_CORE_README', () => {
  it('describes the layout and who writes', () => {
    expect(MEMORY_CORE_README).toContain('todos/');
    expect(MEMORY_CORE_README).toContain('notes/');
    expect(MEMORY_CORE_README).toContain('Pocket Comms');
  });
});

describe('todoStateOf', () => {
  it('is open, closed by itself, or done', () => {
    expect(todoStateOf(todo())).toBe('open');
    expect(todoStateOf(todo({ status: 'done', resolved: '2026-12-05T09:00:00Z' }))).toBe(
      'closed-by-itself',
    );
    // The owner marked it done while it fired.
    expect(todoStateOf(todo({ status: 'done' }))).toBe('done');
    // An investigated to-do the owner closed after its alert resolved.
    expect(
      todoStateOf(
        todo({
          status: 'done',
          resolved: '2026-12-05T09:00:00Z',
          agent: { branch: 'chore/investigate-x', agent: 'x' },
        }),
      ),
    ).toBe('done');
  });
});

describe('todoGroups', () => {
  const firings = [
    todo({ id: 'a-1', alert: { fingerprint: 'disk', startsAt: '2026-12-01T08:00:00Z' } }),
    todo({ id: 'b-1', alert: { fingerprint: 'cpu', startsAt: '2026-12-03T08:00:00Z' } }),
    todo({ id: 'a-3', alert: { fingerprint: 'disk', startsAt: '2026-12-04T08:00:00Z' } }),
    todo({ id: 'a-2', alert: { fingerprint: 'disk', startsAt: '2026-12-02T08:00:00Z' } }),
  ];

  it('makes one group per alert with its latest firing and how often it fired', () => {
    const groups = todoGroups(firings);
    expect(groups.map((group) => [group.latest.id, group.firings])).toStrictEqual([
      ['a-3', 3],
      ['b-1', 1],
    ]);
  });

  it('is empty without to-dos', () => {
    expect(todoGroups([])).toStrictEqual([]);
  });

  it('lists the other firings of a to-do, newest first', () => {
    const latest = firings[2] ?? todo();
    expect(otherFirings(firings, latest).map((each) => each.id)).toStrictEqual(['a-2', 'a-1']);
    expect(otherFirings(firings, firings[1] ?? todo())).toStrictEqual([]);
  });
});

describe('notes and links', () => {
  const note = (body: string): Note => ({
    id: 'docker-cache',
    kind: 'note',
    created: '2026-12-05T08:00:00Z',
    updated: '2026-12-05T08:00:00Z',
    planet: undefined,
    summary: '',
    tags: ['disk'],
    body,
  });

  it('titles a note by its first heading, else by its id', () => {
    expect(noteTitle(note('Intro\n\n#  Disk fills from the cache \n\n# Second'))).toBe(
      'Disk fills from the cache',
    );
    expect(noteTitle(note('No heading here.\n\n## Not a title'))).toBe('docker-cache');
  });

  it('finds the wiki links of a body once each, only valid ids', () => {
    expect(
      wikiLinkIds(
        'See [[2026-12-04-disk-full]] and [[docker-cache]], [[2026-12-04-disk-full]], [[../x]].',
      ),
    ).toStrictEqual(['2026-12-04-disk-full', 'docker-cache']);
  });

  it('names the entry of a changed file', () => {
    expect(entryOfPath('todos/2026-12-04-disk-full.md')).toStrictEqual({
      kind: 'todo',
      id: '2026-12-04-disk-full',
    });
    expect(entryOfPath('notes/docker-cache.md')).toStrictEqual({
      kind: 'note',
      id: 'docker-cache',
    });
    expect(entryOfPath('README.md')).toBeUndefined();
    expect(entryOfPath('notes/.gitkeep')).toBeUndefined();
    expect(entryOfPath('todos/sub/x.md')).toBeUndefined();
  });
});

describe('notes kept by agents (spec 055)', () => {
  const kept: Note = {
    id: 'worktree-no-git-identity',
    kind: 'note',
    created: '2026-12-06T10:00:00.000Z',
    updated: '2026-12-06T11:00:00.000Z',
    planet: 'pocket-comms',
    summary: 'Worktrees have no git identity; set it per commit.',
    tags: ['git', 'worktree'],
    body: '# Worktrees have no git identity\n\nSet `user.name` with `git -c`. See [[local-verify]].',
  };

  it('writes a note as a file and reads it back', () => {
    const file = renderNote(kept);
    expect(file).toContain('updated: "2026-12-06T11:00:00.000Z"');
    expect(file).toContain('planet: "pocket-comms"');
    expect(parseEntry(file, kept.id)).toStrictEqual(kept);
    expect(parseEntry(renderNote({ ...kept, planet: undefined }))).toStrictEqual({
      ...kept,
      planet: undefined,
    });
  });

  it('reads a note from before spec 055 with the fallbacks', () => {
    const old = '---\nid: "colima"\nkind: "note"\ncreated: "2026-12-05"\ntags: []\n---\n# Colima\n';
    expect(parseEntry(old)).toStrictEqual({
      id: 'colima',
      kind: 'note',
      created: '2026-12-05',
      updated: '2026-12-05',
      planet: undefined,
      summary: '',
      tags: [],
      body: '# Colima',
    });
  });

  it('reads a note whose new fields are no text with the fallbacks', () => {
    const odd =
      '---\nid: "x"\nkind: "note"\ncreated: "2026-12-05"\nupdated: 3\nplanet: ""\nsummary: []\ntags: []\n---\n# X\n';
    expect(parseEntry(odd)).toMatchObject({
      updated: '2026-12-05',
      planet: undefined,
      summary: '',
    });
  });

  const input = {
    summary: 'Worktrees have no git identity.',
    planet: 'pocket-comms' as string | null,
    tags: ['git', 'worktree', 'git'],
    body: '# Worktrees have no git identity\n\nText.',
  };
  const planets = new Set(['pocket-comms', 'pocket-cloud']);
  const fieldsOf = (result: ReturnType<typeof parseNoteInput>) =>
    Result.isFailure(result) ? result.failure.issues.map((issue) => issue.field) : [];

  it('accepts a good write and drops duplicate tags', () => {
    expect(parseNoteInput(input, planets)).toStrictEqual(
      Result.succeed({
        summary: 'Worktrees have no git identity.',
        planet: 'pocket-comms',
        tags: ['git', 'worktree'],
        body: '# Worktrees have no git identity\n\nText.',
      }),
    );
    expect(parseNoteInput({ ...input, planet: null }, planets)).toMatchObject(
      Result.succeed({ planet: undefined }),
    );
  });

  it('names the field of each failed check', () => {
    expect(fieldsOf(parseNoteInput({ ...input, body: '  ' }, planets))).toStrictEqual(['body']);
    expect(fieldsOf(parseNoteInput({ ...input, body: 'b'.repeat(20_001) }, planets))).toStrictEqual(
      ['body'],
    );
    expect(fieldsOf(parseNoteInput({ ...input, summary: 'a\nb' }, planets))).toStrictEqual([
      'summary',
    ]);
    expect(fieldsOf(parseNoteInput({ ...input, summary: ' ' }, planets))).toStrictEqual([
      'summary',
    ]);
    expect(fieldsOf(parseNoteInput({ ...input, summary: 's'.repeat(201) }, planets))).toStrictEqual(
      ['summary'],
    );
    expect(
      fieldsOf(
        parseNoteInput({ ...input, tags: Array.from({ length: 21 }, (_, i) => `t${i}`) }, planets),
      ),
    ).toStrictEqual(['tags']);
    expect(fieldsOf(parseNoteInput({ ...input, tags: ['two words'] }, planets))).toStrictEqual([
      'tags',
    ]);
    expect(fieldsOf(parseNoteInput({ ...input, tags: ['t'.repeat(51)] }, planets))).toStrictEqual([
      'tags',
    ]);
    expect(fieldsOf(parseNoteInput({ ...input, planet: 'pluto' }, planets))).toStrictEqual([
      'planet',
    ]);
    expect(parseNoteInput({ ...input, planet: '' }, planets)).toMatchObject(
      Result.fail({
        issues: [{ field: 'planet', message: 'Give a planet, or null for every planet.' }],
      }),
    );
  });

  it('filters notes by planet, tag and text, combined', () => {
    const global = {
      ...kept,
      id: 'effect',
      planet: undefined,
      summary: 'Errors.',
      tags: ['effect'],
      body: '# Effect',
    };
    const cloud = { ...kept, id: 'cloud', planet: 'pocket-cloud', tags: ['docker'] };
    const ids = (filter: Parameters<typeof noteMatches>[1]) =>
      [kept, global, cloud].filter((note) => noteMatches(note, filter)).map((note) => note.id);
    expect(ids({})).toStrictEqual(['worktree-no-git-identity', 'effect', 'cloud']);
    expect(ids({ planet: 'pocket-comms' })).toStrictEqual(['worktree-no-git-identity', 'effect']);
    expect(ids({ tag: 'docker' })).toStrictEqual(['cloud']);
    expect(ids({ q: 'USER.NAME' })).toStrictEqual(['worktree-no-git-identity', 'cloud']);
    expect(ids({ q: 'git identity', planet: 'pocket-comms' })).toStrictEqual([
      'worktree-no-git-identity',
    ]);
    expect(ids({ q: 'effect' })).toStrictEqual(['effect']);
    expect(ids({ q: 'worktree' })).toStrictEqual(['worktree-no-git-identity', 'cloud']);
  });

  it('describes the note fields in the README', () => {
    expect(MEMORY_CORE_README).toContain('`updated`');
    expect(MEMORY_CORE_README).toContain('`summary`');
  });

  it('sends the diagnosis to the memory core path', () => {
    expect(investigationTask(todo())).toContain(
      'POST /api/v1/memory/todos/2026-12-05-vm-disk-filling/diagnosis',
    );
  });
});
