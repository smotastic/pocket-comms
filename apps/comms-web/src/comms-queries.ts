import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
  type InfiniteData,
  type QueryKey,
} from '@tanstack/react-query';
import {
  RequestError,
  type CommsClient,
  type LogbookKindView,
  type LogbookPageView,
  type PullRequestRef,
} from './comms-client.js';

// Query keys and options. The live streams write into the same keys (`live.ts`), so a screen
// reads one cache whether the data came from a request or an event.

export const overviewKey = ['overview'] as const;
export const agentKey = (ref: string) => ['agent', ref] as const;
export const conversationKey = (ref: string) => ['conversation', ref] as const;
export const screenKey = (ref: string) => ['screen', ref] as const;
export const subagentKey = (ref: string, id: string) => ['subagent', ref, id] as const;
export const planetsKey = ['planets'] as const;
export const missionsKey = ['missions'] as const;
export const autopilotKey = ['autopilot'] as const;
export const issuesKey = (planet: string) => ['issues', planet] as const;
export const brainstormKey = ['brainstorm'] as const;
export const todosKey = ['todos'] as const;
export const todoKey = (id: string) => ['todos', id] as const;
/** Every read of the memory core screen (spec 052) lies under this key. */
export const memoryKey = ['memory'] as const;
export const memoryTodosKey = ['memory', 'todos'] as const;
export const notesKey = ['memory', 'notes'] as const;
export const noteKey = (id: string) => ['memory', 'notes', id] as const;
export const memoryChangesKey = ['memory', 'changes'] as const;
export const activityKey = ['activity'] as const;
export const logbookKey = ['logbook'] as const;
/** The multiplexer the overview stream last named; only that stream writes it. */
export const multiplexerKey = ['multiplexer'] as const;
export const quickRepliesKey = ['quick-replies'] as const;
export const speechKey = ['speech'] as const;
export const modelSettingsKey = ['model-settings'] as const;
export const memoryCoreSettingsKey = ['memory-core-settings'] as const;
export const instanceSettingsKey = ['instance-settings'] as const;
export const agentUsageKey = (ref: string) => ['agent-usage', ref] as const;
export const usageKey = ['usage'] as const;
export const pullRequestsKey = (ref: string) => ['pull-requests', ref] as const;
export const taskStartKey = (ref: string, fromIssue: boolean) =>
  ['task-start', ref, fromIssue] as const;
export const pullRequestChangesKey = (ref: string, { owner, name, number }: PullRequestRef) =>
  ['pull-request-changes', ref, owner, name, number] as const;

/** The logbook of one planet and kind, page by page; its stream reads the pages again. */
export const logbookQuery = (
  client: CommsClient,
  filter: { readonly planet?: string | undefined; readonly kind?: LogbookKindView | undefined },
) =>
  // The newest page has no `before`; each older one starts below the page before it.
  infiniteQueryOptions<
    LogbookPageView,
    Error,
    InfiniteData<LogbookPageView>,
    QueryKey,
    number | undefined
  >({
    queryKey: [...logbookKey, filter.planet ?? null, filter.kind ?? null],
    queryFn: ({ pageParam }) => client.logbook({ ...filter, before: pageParam }),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.next,
  });

/** Mission Control, read again every 10 seconds while a screen shows it (spec 035). */
export const missionsQuery = (client: CommsClient) =>
  queryOptions({
    queryKey: missionsKey,
    queryFn: () => client.missions(),
    refetchInterval: 10_000,
  });

export const autopilotQuery = (client: CommsClient) =>
  queryOptions({
    queryKey: autopilotKey,
    queryFn: () => client.autopilot(),
    refetchInterval: 30_000,
  });

/** Every to-do per alert (spec 052), read again every 30 seconds while the screen shows it. */
export const memoryTodosQuery = (client: CommsClient) =>
  queryOptions({
    queryKey: memoryTodosKey,
    queryFn: () => client.memoryTodos(),
    refetchInterval: 30_000,
  });

/**
 * The open to-dos: the rows of every to-do per alert whose state is open (spec 055), so the
 * overview and the To-dos tab's Open filter always agree.
 */
export const openTodosQuery = (client: CommsClient) =>
  queryOptions({
    ...memoryTodosQuery(client),
    select: (list) => ({
      configured: list.configured,
      todos: list.rows.filter((row) => row.state === 'open'),
    }),
  });

export const notesQuery = (client: CommsClient) =>
  queryOptions({ queryKey: notesKey, queryFn: () => client.notes(), refetchInterval: 30_000 });

export const noteQuery = (client: CommsClient, id: string) =>
  queryOptions({ queryKey: noteKey(id), queryFn: () => client.note(id) });

export const memoryChangesQuery = (client: CommsClient) =>
  queryOptions({
    queryKey: memoryChangesKey,
    queryFn: () => client.memoryChanges(),
    refetchInterval: 30_000,
  });

/** One to-do, read again every 30 seconds, so a diagnosis shows up while it is open. */
export const todoQuery = (client: CommsClient, id: string) =>
  queryOptions({
    queryKey: todoKey(id),
    queryFn: () => client.todo(id),
    refetchInterval: 30_000,
  });

export const overviewQuery = (client: CommsClient) =>
  queryOptions({ queryKey: overviewKey, queryFn: () => client.overview() });

/** An agent that is gone is not asked for again, so its screen says so at once. */
export const agentQuery = (client: CommsClient, ref: string) =>
  queryOptions({
    queryKey: agentKey(ref),
    queryFn: () => client.agent(ref),
    retry: (failures, error) =>
      !(error instanceof RequestError && error.status === 404) && failures < 3,
  });

export const conversationQuery = (client: CommsClient, ref: string) =>
  queryOptions({ queryKey: conversationKey(ref), queryFn: () => client.conversation(ref) });

/** A subagent that does not exist will not appear on a second try, so a 404 is not retried. */
export const subagentQuery = (client: CommsClient, ref: string, id: string) =>
  queryOptions({
    queryKey: subagentKey(ref, id),
    queryFn: () => client.subagent(ref, id),
    retry: (failures, error) =>
      !(error instanceof RequestError && error.status === 404) && failures < 3,
  });

/** The screen is read again about once a second while it is shown (spec 004, requirement 10). */
export const screenQuery = (client: CommsClient, ref: string) =>
  queryOptions({
    queryKey: screenKey(ref),
    queryFn: () => client.screen(ref),
    refetchInterval: 1000,
  });

/** The planets in their order, read again each time the New task sheet opens. */
export const planetsQuery = (client: CommsClient) =>
  queryOptions({
    queryKey: planetsKey,
    queryFn: () => client.planets(),
    staleTime: 0,
    select: (data) => data.planets,
  });

export const preflightKey = (planet: string) => ['planets', planet, 'preflight'] as const;

/** A planet's preflight; the server reuses it for 60 seconds, so this asks no more often. */
export const preflightQuery = (client: CommsClient, planet: string) =>
  queryOptions({
    queryKey: preflightKey(planet),
    queryFn: () => client.preflight(planet),
    staleTime: 60_000,
    retry: false,
  });

export const otherRepositoriesKey = ['other-repositories'] as const;

/**
 * The repositories below the root that are not planets, by name (spec 034). The server reads
 * every folder below the root for them, so the app asks only while the owner looks at them.
 */
export const otherRepositoriesQuery = (client: CommsClient) =>
  queryOptions({
    queryKey: otherRepositoriesKey,
    queryFn: () => client.otherRepositories(),
    staleTime: 0,
    select: (data) => data.repositories,
  });

/** A planet's issues, read again every 30 seconds so the agents working on them stay current. */
export const issuesQuery = (client: CommsClient, planet: string) =>
  queryOptions({
    queryKey: issuesKey(planet),
    queryFn: () => client.issues(planet),
    refetchInterval: 30_000,
  });

/** The brainstorm, read when its sheet opens; the stream keeps it current while open. */
export const brainstormQuery = (client: CommsClient) =>
  queryOptions({ queryKey: brainstormKey, queryFn: () => client.brainstorm(), staleTime: 0 });

/** The activity timeline; its stream keeps it current while the page is open. */
export const activityQuery = (client: CommsClient) =>
  queryOptions({ queryKey: activityKey, queryFn: () => client.activity() });

/** Whether the server transcribes; the setting changes only with a restart. */
export const speechQuery = (client: CommsClient) =>
  queryOptions({ queryKey: speechKey, queryFn: () => client.speech(), staleTime: Infinity });

/** The owner's quick replies; the Settings page writes the saved list into the cache. */
export const quickRepliesQuery = (client: CommsClient) =>
  queryOptions({ queryKey: quickRepliesKey, queryFn: () => client.quickReplies() });

/**
 * The agent's attached pull requests (spec 031): read when the conversation opens, every 30
 * seconds while it is open and when the app comes back to the foreground.
 */
export const pullRequestsQuery = (client: CommsClient, ref: string) =>
  queryOptions({
    queryKey: pullRequestsKey(ref),
    queryFn: () => client.pullRequests(ref),
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    staleTime: 0,
  });

/** An attached pull request's changes, read when its sheet opens and on Refresh. */
export const pullRequestChangesQuery = (
  client: CommsClient,
  ref: string,
  pullRequest: PullRequestRef,
) =>
  queryOptions({
    queryKey: pullRequestChangesKey(ref, pullRequest),
    queryFn: () => client.pullRequestChanges(ref, pullRequest),
    staleTime: 0,
    retry: (failures, error) =>
      !(error instanceof RequestError && error.status === 404) && failures < 2,
  });

/**
 * The agent's task start (spec 032): read when the conversation opens and every 5 seconds while
 * one is shown, so Send follows the agent's readiness.
 */
export const taskStartQuery = (client: CommsClient, ref: string, fromIssue: boolean) =>
  queryOptions({
    queryKey: taskStartKey(ref, fromIssue),
    queryFn: async () => (await client.taskStart(ref, fromIssue)) ?? null,
    refetchInterval: (query) => (query.state.data === null ? false : 5_000),
    refetchOnWindowFocus: true,
    staleTime: 0,
  });

/** The model defaults and the models offered (spec 048). */
export const modelSettingsQuery = (client: CommsClient) =>
  queryOptions({ queryKey: modelSettingsKey, queryFn: () => client.modelSettings() });

/** The memory core's setting and status (spec 056). */
export const memoryCoreSettingsQuery = (client: CommsClient) =>
  queryOptions({ queryKey: memoryCoreSettingsKey, queryFn: () => client.memoryCoreSettings() });

export const buddyTokensKey = ['buddy-tokens'] as const;

export const buddyTokensQuery = (client: CommsClient) =>
  queryOptions({ queryKey: buddyTokensKey, queryFn: () => client.buddyTokens() });

export const toolTokensKey = ['tool-tokens'] as const;

export const toolTokensQuery = (client: CommsClient) =>
  queryOptions({ queryKey: toolTokensKey, queryFn: () => client.toolTokens() });

export const homeListenerQuery = (client: CommsClient) =>
  queryOptions({ queryKey: ['home-listener'] as const, queryFn: () => client.homeListener() });

export const missionBotTokensKey = ['mission-bot-tokens'] as const;

export const missionBotTokensQuery = (client: CommsClient) =>
  queryOptions({ queryKey: missionBotTokensKey, queryFn: () => client.missionBotTokens() });

export const instanceSettingsQuery = (client: CommsClient) =>
  queryOptions({ queryKey: instanceSettingsKey, queryFn: () => client.instanceSettings() });

/** An agent's model and usage, read again every 30 seconds while a screen shows it. */
export const agentUsageQuery = (client: CommsClient, ref: string) =>
  queryOptions({
    queryKey: agentUsageKey(ref),
    queryFn: () => client.agentUsage(ref),
    refetchInterval: 30_000,
    retry: false,
  });

/**
 * Claude's usage limits and today's usage since `since`, read again every minute. At midnight the
 * day's usage keeps showing until the new day's arrives, so the usage chip does not blink out.
 */
export const usageQuery = (client: CommsClient, since: number) =>
  queryOptions({
    queryKey: [...usageKey, since],
    queryFn: () => client.usage(since),
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });
