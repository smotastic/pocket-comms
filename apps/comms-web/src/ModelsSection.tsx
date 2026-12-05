import { Alert, Button, Form, SectionHeader, Select, Stack, Text } from '@smotastic/pocket-design';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import {
  RequestError,
  type CommsClient,
  type ModelChoiceView,
  type ModelSettingsView,
} from './comms-client.js';
import { modelSettingsKey, modelSettingsQuery } from './comms-queries.js';

type Kind = 'claude' | 'pi' | 'missions' | 'brainstorm';

const KINDS: ReadonlyArray<{ readonly kind: Kind; readonly label: string; readonly hint: string }> =
  [
    { kind: 'claude', label: 'Claude', hint: 'New tasks and agents started here with Claude.' },
    { kind: 'pi', label: 'Pi', hint: 'New tasks and agents started here with Pi.' },
    { kind: 'missions', label: 'Missions', hint: "Every mission's Claude." },
    { kind: 'brainstorm', label: 'Brainstorm', hint: 'From the next brainstorm turn.' },
  ];

const reasonOf = (error: Error) =>
  error instanceof RequestError && error.issues.length > 0
    ? error.issues.map((issue) => issue.message).join(' ')
    : error.message;

const DefaultSelect = ({
  label,
  hint,
  choice,
  value,
  onChange,
}: {
  readonly label: string;
  readonly hint: string;
  readonly choice: ModelChoiceView;
  readonly value: string;
  readonly onChange: (model: string) => void;
}) => (
  <Select label={label} description={hint} value={value} onChange={onChange}>
    <option value="">Default (the agent&apos;s own)</option>
    {choice.choices.map((option) => (
      <option key={option.id} value={option.id}>
        {option.label}
      </option>
    ))}
  </Select>
);

const valuesOf = (settings: ModelSettingsView): Record<Kind, string> => ({
  claude: settings.claude.default ?? '',
  pi: settings.pi.default ?? '',
  missions: settings.missions.default ?? '',
  brainstorm: settings.brainstorm.default ?? '',
});

const ModelsForm = ({
  client,
  settings,
}: {
  readonly client: CommsClient;
  readonly settings: ModelSettingsView;
}) => {
  const queryClient = useQueryClient();
  const [values, setValues] = useState(() => valuesOf(settings));
  const save = useMutation({
    mutationFn: () => client.saveModelDefaults(values),
    onSuccess: (saved) => queryClient.setQueryData(modelSettingsKey, saved),
  });
  return (
    <Form
      aria-label="Model defaults"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        save.mutate();
      }}
      actions={
        <Button type="submit" pending={save.isPending} pendingLabel="Saving">
          Save
        </Button>
      }
    >
      {KINDS.map(({ kind, label, hint }) => (
        <DefaultSelect
          key={kind}
          label={label}
          hint={hint}
          choice={settings[kind]}
          value={values[kind]}
          onChange={(model) => {
            save.reset();
            setValues((current) => ({ ...current, [kind]: model }));
          }}
        />
      ))}
      {settings.brainstorm.setUp ? null : (
        <Text size="sm" tone="muted">
          The brainstorm is not set up, so it offers no model.
        </Text>
      )}
      {settings.pi.choices.length === 0 ? (
        <Text size="sm" tone="muted">
          Pi lists no models on this machine.
        </Text>
      ) : null}
      {save.isSuccess ? <Text size="sm">Saved.</Text> : null}
      {save.error === null ? null : <Alert>{reasonOf(save.error)}</Alert>}
    </Form>
  );
};

/** Settings' Models (spec 048): the model each kind of agent starts on when Default is chosen. */
export const ModelsSection = ({ client }: { readonly client: CommsClient }) => {
  const settings = useQuery(modelSettingsQuery(client));
  return (
    <Stack gap="sm">
      <SectionHeader title="Models" />
      <Text tone="muted" size="sm">
        The model an agent starts on when you choose Default.
      </Text>
      {settings.error === null ? null : <Alert>{settings.error.message}</Alert>}
      {settings.data === undefined ? (
        settings.isPending ? (
          <Text tone="muted">Loading the models…</Text>
        ) : null
      ) : (
        <ModelsForm client={client} settings={settings.data} />
      )}
    </Stack>
  );
};
