import {
  Alert,
  Button,
  Form,
  Inline,
  Input,
  SaveStatus,
  SectionHeader,
  SegmentedControl,
  Stack,
  Text,
} from '@smotastic/pocket-design';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import {
  RequestError,
  type CommsClient,
  type BuddyTokensView,
  type MadeBuddyTokenView,
  type MadeToolTokenView,
  type ToolTokensView,
  type MissionBotTokensView,
  type InstanceSettingsChangeView,
  type InstanceSettingsView,
  type InstanceSettingView,
} from './comms-client.js';
import {
  buddyTokensKey,
  buddyTokensQuery,
  homeListenerQuery,
  instanceSettingsKey,
  instanceSettingsQuery,
  missionBotTokensKey,
  missionBotTokensQuery,
  toolTokensKey,
  toolTokensQuery,
} from './comms-queries.js';

// The instance's settings on the Settings screen (ADR 0028): one section per group. A plain
// setting is edited in its group's form; a secret is never shown, only whether it is set, and can
// be replaced or removed. A save says that it worked beside its Save button; a setting that needs
// a restart says so there too, and the top of the section offers a Restart button.

const GROUPS: ReadonlyArray<{
  readonly id: string;
  readonly title: string;
  readonly about: string;
}> = [
  {
    id: 'access',
    title: 'Access',
    about:
      'Who may use the app. Without a Tailscale login, only a login link on this machine lets you in (pocket-comms open).',
  },
  { id: 'machine', title: 'The machine', about: 'How agents start on this machine.' },
  {
    id: 'forge',
    title: 'The forge',
    about:
      "Each planet's forge is found from its origin, through the CLI of the forge (tea, gh or glab) as it is logged in on this machine.",
  },
  {
    id: 'flight-archive',
    title: 'Flight archive',
    about: 'The git repository where agents keep specs, plans and tasks.',
  },
  { id: 'logbook', title: 'Logbook', about: 'The PostgreSQL database of the logbook.' },
  { id: 'brainstorm', title: 'Brainstorm', about: "The brainstorm's model." },
  { id: 'voice', title: 'Voice', about: 'Speech to text for voice messages.' },
];

const LABELS: Readonly<Record<string, string>> = {
  port: 'Port',
  allowedLogin: 'Tailscale login',
  multiplexer: 'Multiplexer',
  herdrSocket: "Herdr's socket",
  hcSocket: "hc's socket",
  projectsFolder: 'Projects folder',
  worktreesFolder: 'Worktrees folder',
  agentArguments: 'Agent arguments',
  seedExclusions: 'Left out of the seed',
  flightArchive: 'Flight archive URL',
  databaseUrl: 'Database URL',
  brainstormProvider: 'Provider',
  brainstormModel: 'Model',
  brainstormApiKey: 'API key',
  brainstormThinking: 'Thinking',
  piCredentialFile: "Pi's credential file",
  speechUrl: 'Speech URL',
  speechModel: 'Speech model',
};

const labelOf = (setting: InstanceSettingView) => LABELS[setting.key] ?? setting.key;

const reasonOf = (error: Error) =>
  error instanceof RequestError && error.issues.length > 0
    ? error.issues
        .map((issue) => {
          const label = LABELS[issue.field];
          return label === undefined ? issue.message : `${label}: ${issue.message}`;
        })
        .join(' ')
    : error.message;

const useChange = (client: CommsClient) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change: InstanceSettingsChangeView) => client.changeInstanceSettings(change),
    onSuccess: (answer) => queryClient.setQueryData(instanceSettingsKey, answer),
  });
};

type Change = ReturnType<typeof useChange>;

const STATUS_TEXT = {
  set: 'Set',
  'not-set': 'Not set',
  unreadable: 'Cannot be read — enter it again',
} as const;

/** A secret: its status, and Replace or Remove; the value is never shown. */
const SecretRow = ({
  client,
  setting,
}: {
  readonly client: CommsClient;
  readonly setting: InstanceSettingView;
}) => {
  const change = useChange(client);
  const [replacing, setReplacing] = useState(false);
  const [value, setValue] = useState('');
  const label = labelOf(setting);
  const status = setting.status ?? 'not-set';
  const save = (next: string | null) =>
    change.mutate(
      { secrets: { [setting.key]: next } },
      {
        onSuccess: () => {
          setReplacing(false);
          setValue('');
        },
      },
    );
  return (
    <Stack gap="xs">
      <Text>{`${label}: ${STATUS_TEXT[status]}`}</Text>
      {replacing ? (
        <Form
          aria-label={`Replace the ${label}`}
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            save(value);
          }}
          actions={
            <>
              <Button type="submit" size="sm" pending={change.isPending} pendingLabel="Saving">
                Save
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setReplacing(false)}>
                Cancel
              </Button>
            </>
          }
        >
          <Input
            label={`New ${label}`}
            type="password"
            autoComplete="off"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        </Form>
      ) : (
        <Inline gap="xs">
          <Button size="sm" variant="secondary" onClick={() => setReplacing(true)}>
            {`Replace the ${label}`}
          </Button>
          {status === 'not-set' ? null : (
            <Button
              size="sm"
              variant="ghost"
              pending={change.isPending}
              pendingLabel="Removing"
              onClick={() => save(null)}
            >
              {`Remove the ${label}`}
            </Button>
          )}
        </Inline>
      )}
      {change.isSuccess ? (
        <SaveStatus
          state="saved"
          label={change.variables.secrets?.[setting.key] === null ? 'Removed' : 'Saved'}
        />
      ) : null}
      {change.error === null ? null : <Alert>{reasonOf(change.error)}</Alert>}
    </Stack>
  );
};

/** The mission bot's token of one forge host (spec 067): its status, and Replace or Remove. */
const BotTokenRow = ({
  client,
  host,
  status,
}: {
  readonly client: CommsClient;
  readonly host: string;
  readonly status: MissionBotTokensView['hosts'][number]['status'];
}) => {
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: (next: string | null) =>
      next === null
        ? client.removeMissionBotToken(host)
        : client.replaceMissionBotToken(host, next),
    onSuccess: (answer) => queryClient.setQueryData(missionBotTokensKey, answer),
  });
  const [replacing, setReplacing] = useState(false);
  const [value, setValue] = useState('');
  const label = `mission bot token for ${host}`;
  const save = (next: string | null) =>
    change.mutate(next, {
      onSuccess: () => {
        setReplacing(false);
        setValue('');
      },
    });
  return (
    <Stack gap="xs">
      <Text>{`Mission bot token for ${host}: ${STATUS_TEXT[status]}`}</Text>
      {replacing ? (
        <Form
          aria-label={`Replace the ${label}`}
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            save(value);
          }}
          actions={
            <>
              <Button type="submit" size="sm" pending={change.isPending} pendingLabel="Saving">
                Save
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setReplacing(false)}>
                Cancel
              </Button>
            </>
          }
        >
          <Input
            label={`New ${label}`}
            type="password"
            autoComplete="off"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        </Form>
      ) : (
        <Inline gap="xs">
          <Button size="sm" variant="secondary" onClick={() => setReplacing(true)}>
            {`Replace the ${label}`}
          </Button>
          {status === 'not-set' ? null : (
            <Button
              size="sm"
              variant="ghost"
              pending={change.isPending}
              pendingLabel="Removing"
              onClick={() => save(null)}
            >
              {`Remove the ${label}`}
            </Button>
          )}
        </Inline>
      )}
      {change.isSuccess ? (
        <SaveStatus state="saved" label={change.variables === null ? 'Removed' : 'Saved'} />
      ) : null}
      {change.error === null ? null : <Alert>{reasonOf(change.error)}</Alert>}
    </Stack>
  );
};

/** The mission bot's tokens, one per forge host its missions work on (spec 067). */
const BotTokens = ({ client }: { readonly client: CommsClient }) => {
  const tokens = useQuery(missionBotTokensQuery(client));
  return (
    <Stack gap="sm">
      <Text tone="muted" size="sm">
        The mission bot works as its own user on each forge host, with one token per host.
      </Text>
      {tokens.error === null ? null : <Alert>{tokens.error.message}</Alert>}
      {(tokens.data?.hosts ?? []).map((entry) => (
        <BotTokenRow key={entry.host} client={client} host={entry.host} status={entry.status} />
      ))}
    </Stack>
  );
};

/** A buddy token by its name (spec 070): its status and Revoke. */
const BuddyTokenRow = ({
  client,
  entry,
}: {
  readonly client: CommsClient;
  readonly entry: BuddyTokensView['names'][number];
}) => {
  const queryClient = useQueryClient();
  const revoke = useMutation({
    mutationFn: () => client.revokeBuddyToken(entry.name),
    onSuccess: (answer) => queryClient.setQueryData(buddyTokensKey, answer),
  });
  return (
    <Stack gap="xs">
      <Text>{`Buddy token ${entry.name}: ${entry.status === 'set' ? 'Set' : STATUS_TEXT.unreadable}`}</Text>
      <Inline gap="xs">
        <Button
          size="sm"
          variant="ghost"
          pending={revoke.isPending}
          pendingLabel="Revoking"
          onClick={() => revoke.mutate()}
        >
          {`Revoke the buddy token ${entry.name}`}
        </Button>
      </Inline>
      {revoke.error === null ? null : <Alert>{reasonOf(revoke.error)}</Alert>}
    </Stack>
  );
};

/**
 * The pocket buddies (spec 070, ADR 0032): the home listener they deliver to, with the
 * certificate fingerprint they pin, and their buddy tokens. A new token is shown this once.
 */
const PocketBuddies = ({ client }: { readonly client: CommsClient }) => {
  const queryClient = useQueryClient();
  const listener = useQuery(homeListenerQuery(client));
  const tokens = useQuery(buddyTokensQuery(client));
  const [name, setName] = useState('');
  const [made, setMade] = useState<MadeBuddyTokenView | undefined>(undefined);
  const make = useMutation({
    mutationFn: (next: string) => client.makeBuddyToken(next),
    onSuccess: (answer) => {
      setMade(answer);
      setName('');
      void queryClient.invalidateQueries({ queryKey: buddyTokensKey });
    },
  });
  const home = listener.data;
  return (
    <Stack gap="sm">
      <SectionHeader title="Pocket buddies" />
      {listener.error === null ? null : <Alert>{listener.error.message}</Alert>}
      {home === undefined ? null : home.on ? (
        <>
          <Text>{`Home listener: port ${home.port ?? ''} on every address of this machine`}</Text>
          <Text tone="muted" size="sm">{`Certificate fingerprint: ${home.fingerprint ?? ''}`}</Text>
        </>
      ) : (
        <Text>Home listener: off. Set its port to let pocket buddies deliver.</Text>
      )}
      {tokens.error === null ? null : <Alert>{tokens.error.message}</Alert>}
      {(tokens.data?.names ?? []).map((entry) => (
        <BuddyTokenRow key={entry.name} client={client} entry={entry} />
      ))}
      <Form
        aria-label="Make a buddy token"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          make.mutate(name);
        }}
        actions={
          <Button type="submit" size="sm" pending={make.isPending} pendingLabel="Making">
            Make a buddy token
          </Button>
        }
      >
        <Input
          label="Name of the new buddy token"
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </Form>
      {make.error === null ? null : <Alert>{reasonOf(make.error)}</Alert>}
      {made === undefined ? null : (
        <Stack gap="xs">
          <Alert tone="info">Copy this token to the pocket buddy now. It is not shown again.</Alert>
          <Input label={`Buddy token ${made.name}, shown once`} readOnly value={made.token} />
        </Stack>
      )}
    </Stack>
  );
};

/** A tool token by its name: its status and Revoke. */
const ToolTokenRow = ({
  client,
  entry,
}: {
  readonly client: CommsClient;
  readonly entry: ToolTokensView['names'][number];
}) => {
  const queryClient = useQueryClient();
  const revoke = useMutation({
    mutationFn: () => client.revokeToolToken(entry.name),
    onSuccess: (answer) => queryClient.setQueryData(toolTokensKey, answer),
  });
  return (
    <Stack gap="xs">
      <Text>{`Tool token ${entry.name}: ${entry.status === 'set' ? 'Set' : STATUS_TEXT.unreadable}`}</Text>
      <Inline gap="xs">
        <Button
          size="sm"
          variant="ghost"
          pending={revoke.isPending}
          pendingLabel="Revoking"
          onClick={() => revoke.mutate()}
        >
          {`Revoke the tool token ${entry.name}`}
        </Button>
      </Inline>
      {revoke.error === null ? null : <Alert>{reasonOf(revoke.error)}</Alert>}
    </Stack>
  );
};

/**
 * The tool tokens: an outside agent's server, such as pocket-bridge, sends one as bearer to the
 * MCP server at /mcp. A new token is shown this once.
 */
const ToolTokens = ({ client }: { readonly client: CommsClient }) => {
  const queryClient = useQueryClient();
  const tokens = useQuery(toolTokensQuery(client));
  const [name, setName] = useState('');
  const [made, setMade] = useState<MadeToolTokenView | undefined>(undefined);
  const make = useMutation({
    mutationFn: (next: string) => client.makeToolToken(next),
    onSuccess: (answer) => {
      setMade(answer);
      setName('');
      void queryClient.invalidateQueries({ queryKey: toolTokensKey });
    },
  });
  return (
    <Stack gap="sm">
      <SectionHeader title="Tool tokens" />
      <Text tone="muted" size="sm">
        {
          "Tool tokens let an outside agent's server, such as pocket-bridge, use the tools of Pocket Comms at /mcp."
        }
      </Text>
      {tokens.error === null ? null : <Alert>{tokens.error.message}</Alert>}
      {(tokens.data?.names ?? []).map((entry) => (
        <ToolTokenRow key={entry.name} client={client} entry={entry} />
      ))}
      <Form
        aria-label="Make a tool token"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          make.mutate(name);
        }}
        actions={
          <Button type="submit" size="sm" pending={make.isPending} pendingLabel="Making">
            Make a tool token
          </Button>
        }
      >
        <Input
          label="Name of the new tool token"
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </Form>
      {make.error === null ? null : <Alert>{reasonOf(make.error)}</Alert>}
      {made === undefined ? null : (
        <Stack gap="xs">
          <Alert tone="info">
            Copy this token to the server that calls Pocket Comms now. It is not shown again.
          </Alert>
          <Input label={`Tool token ${made.name}, shown once`} readOnly value={made.token} />
        </Stack>
      )}
    </Stack>
  );
};

/** What a save of plain settings says: whether one of them waits for a restart. */
const savedLabel = (change: Change, settings: ReadonlyArray<InstanceSettingView>) => {
  const keys = Object.keys(change.variables?.values ?? {});
  return settings.some((setting) => setting.needsRestart && keys.includes(setting.key))
    ? 'Saved. Takes effect after a restart.'
    : 'Saved';
};

/**
 * The plain settings of one group in one form; only changed settings are sent. The save lives
 * here, not in the form: a saved value starts the form again, and the save's answer stays.
 */
const PlainSettings = ({
  client,
  title,
  settings,
}: {
  readonly client: CommsClient;
  readonly title: string;
  readonly settings: ReadonlyArray<InstanceSettingView>;
}) => {
  const change = useChange(client);
  return (
    <Stack gap="sm">
      <PlainForm
        // A new saved value starts the form again from it.
        key={JSON.stringify(settings.map((setting) => setting.value ?? null))}
        change={change}
        title={title}
        settings={settings}
      />
      {change.isSuccess ? <SaveStatus state="saved" label={savedLabel(change, settings)} /> : null}
      {change.error === null ? null : <Alert>{reasonOf(change.error)}</Alert>}
    </Stack>
  );
};

/** The form of a group's plain settings. */
const PlainForm = ({
  change,
  title,
  settings,
}: {
  readonly change: Change;
  readonly title: string;
  readonly settings: ReadonlyArray<InstanceSettingView>;
}) => {
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(settings.map((setting) => [setting.key, setting.value ?? ''])),
  );
  const changed = () => {
    const values: Record<string, string | null> = {};
    for (const setting of settings) {
      const draft = (drafts[setting.key] ?? '').trim();
      if (draft === (setting.value ?? '')) continue;
      values[setting.key] = draft === '' ? null : draft;
    }
    return values;
  };
  const edit = (key: string, value: string) => {
    change.reset();
    setDrafts((current) => ({ ...current, [key]: value }));
  };
  return (
    <Form
      aria-label={`${title} settings`}
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        const values = changed();
        if (Object.keys(values).length > 0) change.mutate({ values });
      }}
      actions={
        <Button type="submit" pending={change.isPending} pendingLabel="Saving">
          Save
        </Button>
      }
    >
      {settings.map((setting) => {
        const label = labelOf(setting);
        const hint = setting.needsRestart ? 'Takes effect after a restart.' : undefined;
        if (setting.kind === 'choice' && setting.choices !== undefined) {
          const options = setting.choices.map((choice) => ({ id: choice, label: choice }));
          return (
            <SegmentedControl
              key={setting.key}
              label={label}
              options={options}
              selected={drafts[setting.key] || setting.defaultValue || options[0]?.id || ''}
              onSelect={(next) => edit(setting.key, next)}
            />
          );
        }
        return (
          <Input
            key={setting.key}
            label={label}
            autoComplete="off"
            {...(hint === undefined ? {} : { description: hint })}
            placeholder={setting.defaultValue ?? 'Not set'}
            value={drafts[setting.key] ?? ''}
            onChange={(event) => edit(setting.key, event.target.value)}
          />
        );
      })}
    </Form>
  );
};

/** Says that a changed setting needs a restart, and restarts the server when it can. */
const RestartNotice = ({
  client,
  settings,
}: {
  readonly client: CommsClient;
  readonly settings: InstanceSettingsView;
}) => {
  const queryClient = useQueryClient();
  const restart = useMutation({
    mutationFn: () => client.restartServer(),
    // The server is back after its service manager starts it again; read the settings then.
    onSuccess: () =>
      setTimeout(() => void queryClient.invalidateQueries({ queryKey: instanceSettingsKey }), 5000),
  });
  if (!settings.restartNeeded) return null;
  const action = !settings.canRestart ? undefined : restart.isSuccess ? (
    <Text tone="muted">Restarting… the app reconnects by itself.</Text>
  ) : (
    <Button
      size="sm"
      pending={restart.isPending}
      pendingLabel="Restarting"
      onClick={() => restart.mutate()}
    >
      Restart
    </Button>
  );
  return (
    <Alert tone="info" {...(action === undefined ? {} : { action })}>
      {settings.canRestart
        ? 'A changed setting takes effect after a restart of the server.'
        : 'A changed setting takes effect after a restart. No service manager runs this server: restart it by hand.'}
      {restart.error === null ? null : ` ${reasonOf(restart.error)}`}
    </Alert>
  );
};

const Loaded = ({
  client,
  settings,
}: {
  readonly client: CommsClient;
  readonly settings: InstanceSettingsView;
}) => (
  <>
    <RestartNotice client={client} settings={settings} />
    {settings.problem === undefined || settings.problem === null ? null : (
      <Alert>{`${settings.problem} Its settings use their defaults until you save.`}</Alert>
    )}
    {GROUPS.map((group) => {
      const inGroup = settings.settings.filter((setting) => setting.group === group.id);
      // The forge group always shows the mission bot's tokens.
      if (inGroup.length === 0 && group.id !== 'forge') return null;
      const plain = inGroup.filter((setting) => !setting.secret);
      const secrets = inGroup.filter((setting) => setting.secret);
      return (
        <Stack key={group.id} gap="sm">
          <SectionHeader title={group.title} />
          <Text tone="muted" size="sm">
            {group.about}
          </Text>
          {plain.length === 0 ? null : (
            <PlainSettings client={client} title={group.title} settings={plain} />
          )}
          {secrets.map((setting) => (
            <SecretRow key={setting.key} client={client} setting={setting} />
          ))}
          {group.id === 'forge' ? <BotTokens client={client} /> : null}
        </Stack>
      );
    })}
    <PocketBuddies client={client} />
    <ToolTokens client={client} />
  </>
);

/** The instance's settings, one section per group. */
export const InstanceSettingsSection = ({ client }: { readonly client: CommsClient }) => {
  const settings = useQuery(instanceSettingsQuery(client));
  return (
    <Stack gap="lg">
      {settings.error === null ? null : <Alert>{settings.error.message}</Alert>}
      {settings.data === undefined ? (
        settings.isPending ? (
          <Text tone="muted">Loading the settings…</Text>
        ) : null
      ) : (
        <Loaded client={client} settings={settings.data} />
      )}
    </Stack>
  );
};
