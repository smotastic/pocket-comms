import {
  Alert,
  AppBar,
  Button,
  DescriptionList,
  Form,
  Heading,
  IconButton,
  Inline,
  Link,
  LinkButton,
  List,
  ListRow,
  Markdown,
  Page,
  SectionHeader,
  SegmentedControl,
  Sheet,
  SheetHeader,
  Stack,
  Text,
  type ListRowMeta,
  type ListRowTone,
} from '@smotastic/pocket-design';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { BrainstormAction } from './Brainstorm.js';
import type {
  AgentToStart,
  CommsClient,
  InvestigationStartedView,
  TodoSummaryView,
  TodoView,
} from './comms-client.js';
import { memoryKey, todoKey, todoQuery, todosKey, openTodosQuery } from './comms-queries.js';
import { useNow } from './live.js';
import { ModelPicker } from './ModelPicker.js';
import { since } from './since.js';

// The to-dos of the memory core (spec 051): a section on the overview and one to-do at
// `/todos/<id>`, from which the owner starts its investigation. The list of every to-do is the
// memory core screen's To-dos tab (spec 052).

type TodoState = 'firing' | 'resolved' | 'investigating';

const stateOf = (todo: TodoSummaryView | TodoView): TodoState =>
  todo.investigation !== null ? 'investigating' : todo.resolved !== null ? 'resolved' : 'firing';

const TONES: Readonly<Record<TodoState, ListRowTone>> = {
  firing: 'warning',
  resolved: 'success',
  investigating: 'accent',
};

const metaOf = (todo: TodoSummaryView): ReadonlyArray<ListRowMeta> => [
  { text: todo.source },
  { text: todo.planet },
  ...(todo.investigation === null ? [] : [{ text: 'investigating', tone: 'accent' as const }]),
  ...(todo.resolved === null ? [] : [{ text: 'resolved', tone: 'success' as const }]),
];

const TodoRows = ({
  label,
  todos,
  onTodo,
}: {
  readonly label: string;
  readonly todos: ReadonlyArray<TodoSummaryView>;
  readonly onTodo: (id: string) => void;
}) => {
  const now = useNow();
  return (
    <List aria-label={label}>
      {todos.map((todo) => (
        <ListRow
          key={todo.id}
          status={{ tone: TONES[stateOf(todo)], pulse: stateOf(todo) === 'investigating' }}
          title={todo.title}
          trailing={since(Date.parse(todo.created), now)}
          meta={metaOf(todo)}
          onClick={() => onTodo(todo.id)}
        />
      ))}
    </List>
  );
};

/**
 * The overview's to-dos: the open ones, with a link to all of them. It shows nothing while the
 * instance has no memory core or no open to-do, and nothing when they cannot be read.
 */
export const TodosSection = ({
  client,
  onTodo,
}: {
  readonly client: CommsClient;
  readonly onTodo: (id: string) => void;
}) => {
  const todos = useQuery(openTodosQuery(client));
  const list = todos.data;
  if (list === undefined || !list.configured || list.todos.length === 0) return null;
  return (
    <section aria-label="To-dos">
      <Stack gap="xs">
        <SectionHeader title="To-dos" count={list.todos.length} />
        <TodoRows label="To-dos" todos={list.todos.slice(0, 3)} onTodo={onTodo} />
        <Inline gap="sm">
          <Link href="/memory?tab=todos">All to-dos</Link>
        </Inline>
      </Stack>
    </section>
  );
};

const KINDS: ReadonlyArray<{ readonly id: AgentToStart; readonly label: string }> = [
  { id: 'claude', label: 'Claude' },
  { id: 'pi', label: 'Pi' },
];

/** The agent choice of an investigation, as a new task offers it; Claude first. */
const InvestigateForm = ({
  client,
  todo,
  onStarted,
}: {
  readonly client: CommsClient;
  readonly todo: TodoView;
  readonly onStarted: (started: InvestigationStartedView) => void;
}) => {
  const [kind, setKind] = useState<AgentToStart>('claude');
  const [model, setModel] = useState('');
  const start = useMutation({
    mutationFn: () => client.investigate(todo.id, kind, model === '' ? undefined : model),
    onSuccess: onStarted,
  });
  const name = kind === 'pi' ? 'Pi' : 'Claude';
  return (
    <Form
      aria-label={`Investigate ${todo.title}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (!start.isPending) start.mutate();
      }}
      actions={
        <Button type="submit" disabled={start.isPending}>
          {start.isPending ? 'Starting…' : `Start ${name}`}
        </Button>
      }
    >
      <Text tone="muted">
        {name} starts on {todo.planet} in a new worktree on chore/investigate-{todo.id}, with the
        alert as its task. It diagnoses only and asks you before any change.
      </Text>
      <SegmentedControl
        label="Agent"
        options={KINDS}
        selected={kind}
        onSelect={(chosen) => {
          setKind(chosen);
          setModel('');
        }}
      />
      <ModelPicker client={client} kind={kind} value={model} onChange={setModel} />
      {start.error === null ? null : <Alert>{start.error.message}</Alert>}
    </Form>
  );
};

const STATE_WORDS: Readonly<Record<TodoState, string>> = {
  firing: 'Firing',
  resolved: 'Resolved',
  investigating: 'Investigating',
};

const FIRING_WORDS: Readonly<Record<TodoView['otherFirings'][number]['state'], ListRowMeta>> = {
  open: { text: 'open', tone: 'warning' },
  'closed-by-itself': { text: 'closed by itself', tone: 'warning' },
  done: { text: 'done', tone: 'success' },
};

/** The other firings of the to-do's alert (spec 052), newest first; a tap opens one. */
const OtherFirings = ({
  todo,
  onTodo,
}: {
  readonly todo: TodoView;
  readonly onTodo: (id: string) => void;
}) => {
  const now = useNow();
  if (todo.otherFirings.length === 0) return null;
  return (
    <section aria-label="Other firings">
      <Stack gap="xs">
        <SectionHeader title="Other firings" count={todo.otherFirings.length} />
        <List aria-label="Other firings">
          {todo.otherFirings.map((firing) => (
            <ListRow
              key={firing.id}
              status={{ tone: firing.state === 'open' ? 'warning' : 'muted' }}
              title={new Date(firing.startsAt).toLocaleString()}
              trailing={since(Date.parse(firing.startsAt), now)}
              meta={[FIRING_WORDS[firing.state]]}
              onClick={() => onTodo(firing.id)}
            />
          ))}
        </List>
      </Stack>
    </section>
  );
};

const Details = ({
  todo,
  onTodo,
}: {
  readonly todo: TodoView;
  readonly onTodo: (id: string) => void;
}) => {
  const labels = Object.entries(todo.labels);
  return (
    <Stack gap="lg">
      {todo.description === '' ? null : <Markdown text={todo.description} />}
      {labels.length === 0 ? null : (
        <section aria-label="Labels">
          <Stack gap="xs">
            <SectionHeader title="Labels" count={labels.length} />
            <DescriptionList
              label="Labels"
              items={labels.map(([term, details]) => ({ term, details }))}
            />
          </Stack>
        </section>
      )}
      {todo.links.length === 0 ? null : (
        <section aria-label="Links">
          <Stack gap="xs">
            <SectionHeader title="Links" />
            <Inline gap="sm">
              {todo.links.map((link) => (
                <Link key={link.url} href={link.url} external>
                  {link.label}
                </Link>
              ))}
            </Inline>
          </Stack>
        </section>
      )}
      <section aria-label="Diagnosis">
        <Stack gap="xs">
          <SectionHeader title="Diagnosis" />
          {todo.diagnosis === null ? (
            <Text tone="muted">
              {todo.investigation === null
                ? 'No investigation yet.'
                : 'The investigation has not reported yet.'}
            </Text>
          ) : (
            <Markdown text={todo.diagnosis} />
          )}
        </Stack>
      </section>
      <OtherFirings todo={todo} onTodo={onTodo} />
    </Stack>
  );
};

/**
 * `/todos/<id>`: one to-do, its state and its actions. Investigate opens the agent choice; a
 * to-do with an investigation opens its agent instead, or names its branch when the agent is gone.
 */
export const TodoPage = ({
  client,
  id,
  onBack,
  onAgent,
  onTodo,
}: {
  readonly client: CommsClient;
  readonly id: string;
  readonly onBack: () => void;
  /** Opens another to-do, such as an earlier firing of the same alert. */
  readonly onTodo: (id: string) => void;
  /** Opens an agent's conversation, with a note of what did not happen at its start. */
  readonly onAgent: (ref: string, note: string | undefined) => void;
}) => {
  const queryClient = useQueryClient();
  const todo = useQuery(todoQuery(client, id));
  const [investigating, setInvestigating] = useState(false);
  const done = useMutation({
    mutationFn: () => client.markTodoDone(id),
    onSuccess: (changed) => {
      queryClient.setQueryData(todoKey(id), changed);
      void queryClient.invalidateQueries({ queryKey: todosKey });
      void queryClient.invalidateQueries({ queryKey: memoryKey });
      onBack();
    },
  });
  const data = todo.data;

  const started = (result: InvestigationStartedView) => {
    setInvestigating(false);
    void queryClient.invalidateQueries({ queryKey: todosKey });
    void queryClient.invalidateQueries({ queryKey: memoryKey });
    const notes = [result.agent?.note, result.todoNote].filter((note) => note !== undefined);
    const note = notes.length === 0 ? undefined : notes.join(' ');
    if (result.agent?.started === true) onAgent(result.agent.ref, note);
  };

  return (
    <>
      <AppBar
        start={<IconButton icon="back" label="Back" onClick={onBack} />}
        title="To-do"
        end={<BrainstormAction />}
      />
      <Page
        header={
          data === undefined ? undefined : (
            <Stack gap="xs">
              <Heading level={1}>{data.title}</Heading>
              <Text tone="muted">
                {[
                  data.source,
                  data.planet,
                  STATE_WORDS[stateOf(data)],
                  data.status === 'done' ? 'done' : undefined,
                  `since ${new Date(data.startsAt).toLocaleString()}`,
                ]
                  .filter((part) => part !== undefined)
                  .join(' · ')}
              </Text>
            </Stack>
          )
        }
      >
        <Stack gap="lg">
          {todo.error === null ? null : <Alert>{todo.error.message}</Alert>}
          {data === undefined ? (
            todo.isPending ? (
              <Text tone="muted">Loading the to-do…</Text>
            ) : null
          ) : (
            <>
              <Inline gap="sm">
                {data.investigation === null ? (
                  <Button onClick={() => setInvestigating(true)}>Investigate</Button>
                ) : data.investigation.live ? (
                  <LinkButton href={`/agents/${encodeURIComponent(data.investigation.agent)}`}>
                    Open investigation
                  </LinkButton>
                ) : (
                  <Text tone="muted">
                    The investigation on {data.investigation.branch} has no running agent.
                  </Text>
                )}
                {data.status === 'done' ? null : (
                  <Button
                    variant="secondary"
                    disabled={done.isPending}
                    onClick={() => done.mutate()}
                  >
                    {done.isPending ? 'Marking done…' : 'Mark done'}
                  </Button>
                )}
              </Inline>
              {done.error === null ? null : <Alert>{done.error.message}</Alert>}
              <Details todo={data} onTodo={onTodo} />
              <Sheet
                open={investigating}
                label="Investigate"
                bodyLabel="Investigate form"
                onClose={() => setInvestigating(false)}
                header={
                  <SheetHeader title="Investigate" subtitle={data.title}>
                    <IconButton
                      icon="close"
                      label="Close"
                      onClick={() => setInvestigating(false)}
                    />
                  </SheetHeader>
                }
              >
                {investigating ? (
                  <InvestigateForm client={client} todo={data} onStarted={started} />
                ) : null}
              </Sheet>
            </>
          )}
        </Stack>
      </Page>
    </>
  );
};
