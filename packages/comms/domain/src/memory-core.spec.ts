import { describe, expect, it } from '@effect/vitest';
import {
  applyAlerts,
  investigationBranch,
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
    expect(task).toContain('/api/v1/todos/2026-12-05-vm-disk-filling/diagnosis');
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
