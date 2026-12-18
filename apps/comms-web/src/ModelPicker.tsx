import { Select } from '@smotastic/pocket-design';
import { useQuery } from '@tanstack/react-query';
import type { CommsClient, ModelChoiceView } from './comms-client.js';
import { modelSettingsQuery } from './comms-queries.js';

/** The kinds of model choice: an agent to start, or the missions default. */
export type ModelKind = 'claude' | 'pi' | 'missions';

/** The words of a model id among the choices, or the id itself. */
export const modelLabel = (choice: ModelChoiceView | undefined, id: string): string =>
  choice?.choices.find((option) => option.id === id)?.label ?? id;

/** "Default", with the Settings default it stands for when there is one. */
export const defaultLabel = (choice: ModelChoiceView | undefined): string =>
  choice?.default === undefined || choice.default === null
    ? 'Default'
    : `Default · ${modelLabel(choice, choice.default)}`;

/**
 * The model an agent starts on (spec 048): Default, which is the Settings default of its kind or
 * the agent's own, or one of the models its kind offers. The empty value is Default.
 */
export const ModelPicker = ({
  client,
  kind,
  value,
  onChange,
  label = 'Model',
  error,
  disabled = false,
}: {
  readonly client: CommsClient;
  readonly kind: ModelKind;
  readonly value: string;
  readonly onChange: (model: string) => void;
  readonly label?: string;
  readonly error?: string | undefined;
  readonly disabled?: boolean;
}) => {
  const settings = useQuery(modelSettingsQuery(client));
  const choice = settings.data?.[kind];
  return (
    <Select
      label={label}
      value={value}
      onChange={onChange}
      disabled={disabled}
      {...(error === undefined ? {} : { error })}
    >
      <option value="">{defaultLabel(choice)}</option>
      {(choice?.choices ?? []).map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      ))}
    </Select>
  );
};
