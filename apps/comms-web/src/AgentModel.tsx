import {
  Alert,
  Button,
  DescriptionList,
  SectionHeader,
  Select,
  Stack,
  Text,
} from '@smotastic/pocket-design';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { AgentView, CommsClient } from './comms-client.js';
import { agentUsageKey, agentUsageQuery, modelSettingsQuery } from './comms-queries.js';
import { costWords, tokenWords } from './usage-words.js';

/** Only an idle or done agent takes a new model: between two of its turns (spec 048). */
const takesModel = (status: AgentView['status']) => status === 'idle' || status === 'done';

/**
 * A Claude or Pi agent's model and usage over its conversation, and Change model (spec 048):
 * `/model <name>` goes to the agent only while it is idle or done.
 */
export const AgentModel = ({
  client,
  agent,
}: {
  readonly client: CommsClient;
  readonly agent: AgentView & { readonly format: 'claude' | 'pi' };
}) => {
  const queryClient = useQueryClient();
  const usage = useQuery(agentUsageQuery(client, agent.ref));
  const settings = useQuery(modelSettingsQuery(client));
  const choices = settings.data?.[agent.format].choices ?? [];
  const [model, setModel] = useState('');
  const change = useMutation({
    mutationFn: (chosen: string) => client.changeModel(agent.ref, chosen),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: agentUsageKey(agent.ref) }),
  });
  const ready = takesModel(agent.status);
  const cost = usage.data === undefined ? undefined : costWords(usage.data.cost);

  return (
    <Stack gap="xs">
      <SectionHeader title="Model and usage" />
      {usage.data === undefined ? (
        <Text size="sm" tone="muted">
          {usage.isError ? 'The usage cannot be read now.' : 'Reading the usage…'}
        </Text>
      ) : (
        <DescriptionList
          label="Model and usage"
          items={[
            { term: 'Model', details: usage.data.model ?? 'Not known yet' },
            { term: 'Tokens', details: tokenWords(usage.data) },
            { term: 'Cost', details: cost ?? 'No price for this model' },
          ]}
        />
      )}
      <Select
        label="Change model"
        value={model}
        onChange={(chosen) => {
          setModel(chosen);
          change.reset();
        }}
        disabled={!ready || choices.length === 0}
      >
        <option value="">Choose a model</option>
        {choices.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </Select>
      {ready ? null : (
        <Text size="sm" tone="muted">
          The model changes once the agent is idle or done.
        </Text>
      )}
      <Button
        variant="secondary"
        disabled={!ready || model === '' || change.isPending}
        onClick={() => change.mutate(model)}
      >
        {change.isPending ? 'Changing…' : 'Change model'}
      </Button>
      {change.isSuccess ? <Text size="sm">Sent /model {model}.</Text> : null}
      {change.error === null ? null : <Alert>{change.error.message}</Alert>}
    </Stack>
  );
};
