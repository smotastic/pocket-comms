import {
  Alert,
  Badge,
  Button,
  DescriptionList,
  Disclosure,
  Form,
  Input,
  SectionHeader,
  SegmentedControl,
  Stack,
  Switch,
  Text,
  type BadgeTone,
} from '@smotastic/pocket-design';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { RequestError, type CommsClient, type MemoryCoreSettingsView } from './comms-client.js';
import { memoryCoreSettingsKey, memoryCoreSettingsQuery, memoryKey } from './comms-queries.js';

type Host = 'gitea' | 'github' | 'gitlab';
/** Where the memory core lives: on this machine only (spec 066), or on a git host. */
type Place = 'local' | Host;
type State = MemoryCoreSettingsView['status']['state'];
type Setting = NonNullable<MemoryCoreSettingsView['setting']>;
type RemoteSetting = Exclude<Setting, { readonly access: 'local' }>;

const isRemote = (setting: Setting | null | undefined): setting is RemoteSetting =>
  setting !== undefined && setting !== null && setting.access !== 'local';

const PLACES: ReadonlyArray<{ readonly id: Place; readonly label: string }> = [
  { id: 'local', label: 'Local only' },
  { id: 'gitea', label: 'Gitea' },
  { id: 'github', label: 'GitHub' },
  { id: 'gitlab', label: 'GitLab' },
];

const HOST_NAMES: Readonly<Record<Host, string>> = {
  gitea: 'Gitea',
  github: 'GitHub',
  gitlab: 'GitLab',
};

const TOKEN_HINTS: Readonly<Record<Host, string>> = {
  gitea: 'An access token with write:repository and write access to the repository.',
  github: 'A fine-grained token with Contents: read and write on this repository only.',
  gitlab: 'A project or personal access token with write_repository and read_api.',
};

const STATES: Readonly<Record<State, { readonly label: string; readonly tone: BadgeTone }>> = {
  none: { label: 'Not set', tone: 'muted' },
  unchecked: { label: 'Not checked yet', tone: 'muted' },
  connected: { label: 'Connected', tone: 'success' },
  failing: { label: 'Not reachable', tone: 'danger' },
  local: { label: 'Local only', tone: 'muted' },
};

const originOf = (url: string) => {
  try {
    return new URL(url.trim()).origin;
  } catch {
    return undefined;
  }
};

const reasonOf = (error: Error) =>
  error instanceof RequestError && error.issues.length > 0
    ? [...new Set(error.issues.map((issue) => issue.message))].join(' ')
    : error.message;

/** The line under the summary: who it is connected as, or why it fails. */
const statusLine = ({ status }: MemoryCoreSettingsView) =>
  status.state === 'connected'
    ? `Connected as ${status.user ?? 'the token’s user'}.`
    : (status.reason ?? undefined);

const Summary = ({ settings }: { readonly settings: MemoryCoreSettingsView }) => {
  const { setting, author, status } = settings;
  const state = STATES[status.state];
  const badge = (
    <Badge tone={state.tone} indicator="dot">
      {state.label}
    </Badge>
  );
  const commitsBy = {
    term: 'Commits by',
    details:
      author === undefined || author === null
        ? 'Known after the first check'
        : `${author.name} <${author.email}>`,
  };
  const items =
    setting === undefined || setting === null
      ? [{ term: 'Status', details: badge }]
      : setting.access === 'local'
        ? [{ term: 'Where', details: 'Local only' }, commitsBy, { term: 'Status', details: badge }]
        : [
            { term: 'Git host', details: HOST_NAMES[setting.host] },
            { term: 'Repository', details: setting.url },
            {
              term: 'Access',
              details:
                setting.access === 'mission-bot'
                  ? 'Mission bot'
                  : setting.tokenSet
                    ? 'Token (set)'
                    : 'No token',
            },
            commitsBy,
            { term: 'Status', details: badge },
          ];
  const line = statusLine(settings);
  return (
    <>
      <DescriptionList label="Memory core" items={items} />
      {line === undefined ? null : (
        <Text size="sm" tone="muted">
          {line}
        </Text>
      )}
    </>
  );
};

const ChangeForm = ({
  client,
  settings,
  onSaved,
}: {
  readonly client: CommsClient;
  readonly settings: MemoryCoreSettingsView;
  readonly onSaved: () => void;
}) => {
  const queryClient = useQueryClient();
  const setting = settings.setting ?? undefined;
  const savedLocal = setting?.access === 'local';
  const saved = isRemote(setting) ? setting : undefined;
  const [place, setPlace] = useState<Place>(
    savedLocal ? 'local' : (saved?.host ?? (settings.missionBotAvailable ? 'gitea' : 'github')),
  );
  const host = place === 'local' ? undefined : place;
  const [url, setUrl] = useState(saved?.url ?? '');
  const [missionBot, setMissionBot] = useState(
    saved === undefined ? settings.missionBotAvailable : saved.access === 'mission-bot',
  );
  const [token, setToken] = useState('');
  const bot = host === 'gitea' && settings.missionBotAvailable && missionBot;
  // The server keeps the saved token only for the same git host and server.
  const tokenKept =
    saved?.tokenSet === true && saved.host === host && originOf(saved.url) === originOf(url);
  const save = useMutation({
    mutationFn: () =>
      client.saveMemoryCoreSettings(
        host === undefined
          ? { access: 'local' }
          : {
              host,
              url: url.trim(),
              access: bot ? 'mission-bot' : 'token',
              ...(bot || token.trim() === '' ? {} : { token: token.trim() }),
            },
      ),
    onSuccess: (answer) => {
      queryClient.setQueryData(memoryCoreSettingsKey, answer);
      // Another repository has other entries.
      void queryClient.invalidateQueries({ queryKey: memoryKey });
      setToken('');
      onSaved();
    },
  });
  const edited = () => save.reset();
  return (
    <Stack gap="sm">
      <Form
        aria-label="Change the memory core"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          save.mutate();
        }}
        actions={
          <Button type="submit" pending={save.isPending} pendingLabel="Checking">
            Check and save
          </Button>
        }
      >
        <SegmentedControl
          label="Where the memory core lives"
          options={PLACES}
          selected={place}
          onSelect={(next) => {
            edited();
            setPlace(next);
          }}
        />
        {host === undefined ? (
          <Text size="sm" tone="muted">
            The memory core stays on this machine and is never pushed. Its entries and history stay.
          </Text>
        ) : (
          <RemoteFields
            host={host}
            savedLocal={savedLocal}
            missionBotAvailable={settings.missionBotAvailable}
            url={url}
            onUrl={(next) => {
              edited();
              setUrl(next);
            }}
            missionBot={missionBot}
            onMissionBot={(on) => {
              edited();
              setMissionBot(on);
            }}
            bot={bot}
            token={token}
            tokenKept={tokenKept}
            onToken={(next) => {
              edited();
              setToken(next);
            }}
          />
        )}
      </Form>
      {save.error === null ? null : <Alert>{reasonOf(save.error)}</Alert>}
    </Stack>
  );
};

/** The fields of a memory core on a git host: its URL, the mission bot or a token. */
const RemoteFields = ({
  host,
  savedLocal,
  missionBotAvailable,
  url,
  onUrl,
  missionBot,
  onMissionBot,
  bot,
  token,
  tokenKept,
  onToken,
}: {
  readonly host: Host;
  readonly savedLocal: boolean;
  readonly missionBotAvailable: boolean;
  readonly url: string;
  readonly onUrl: (url: string) => void;
  readonly missionBot: boolean;
  readonly onMissionBot: (on: boolean) => void;
  readonly bot: boolean;
  readonly token: string;
  readonly tokenKept: boolean;
  readonly onToken: (token: string) => void;
}) => (
  <>
    <Input
      label="Repository URL"
      description="The HTTP or HTTPS clone URL, such as https://github.com/you/memory-core.git."
      autoComplete="off"
      value={url}
      onChange={(event) => onUrl(event.target.value)}
    />
    {host === 'gitea' && missionBotAvailable ? (
      <Switch
        label="Use the mission bot"
        description="Only for a repository on the app's Gitea; it needs no token."
        isSelected={missionBot}
        onChange={onMissionBot}
      />
    ) : null}
    {bot ? null : (
      <Input
        label="Token"
        type="password"
        autoComplete="off"
        description={TOKEN_HINTS[host]}
        placeholder={tokenKept ? 'Set (type to replace)' : 'Not set'}
        value={token}
        onChange={(event) => onToken(event.target.value)}
      />
    )}
    <Text size="sm" tone="muted">
      {savedLocal
        ? 'An empty repository gets the local history. A repository with commits is taken only while the local memory core has no entries.'
        : 'An empty repository gets the current history. A repository with commits keeps its own entries.'}
    </Text>
  </>
);

const Loaded = ({
  client,
  settings,
}: {
  readonly client: CommsClient;
  readonly settings: MemoryCoreSettingsView;
}) => {
  const unset = settings.setting === undefined || settings.setting === null;
  const [open, setOpen] = useState(unset);
  return (
    <>
      <Summary settings={settings} />
      <Disclosure title="Change the memory core" expanded={open} onExpandedChange={setOpen}>
        <ChangeForm
          // A new saved setting starts the form again from it.
          key={JSON.stringify(settings.setting ?? null)}
          client={client}
          settings={settings}
          onSaved={() => setOpen(false)}
        />
      </Disclosure>
    </>
  );
};

/**
 * Settings' Memory core (spec 056): the git host, repository and access of the memory core, the
 * commits' author and the status; "Change the memory core" checks a new setting and keeps it. The
 * token is never shown.
 */
export const MemoryCoreSection = ({ client }: { readonly client: CommsClient }) => {
  const settings = useQuery(memoryCoreSettingsQuery(client));
  return (
    <Stack gap="sm">
      <SectionHeader title="Memory core" />
      <Text tone="muted" size="sm">
        The git repository of to-dos and notes: on this machine only, or on a git host where Pocket
        Comms pushes every change.
      </Text>
      {settings.error === null ? null : <Alert>{settings.error.message}</Alert>}
      {settings.data === undefined ? (
        settings.isPending ? (
          <Text tone="muted">Loading the memory core…</Text>
        ) : null
      ) : (
        <Loaded client={client} settings={settings.data} />
      )}
    </Stack>
  );
};
