import type { ModelOption } from '@pocket-comms/comms-domain';

/** The models of one kind the owner may choose, and the default they set (none is Default). */
export interface ModelChoiceDto {
  readonly choices: ReadonlyArray<ModelOption>;
  readonly default: string | undefined;
}

/** The brainstorm's models; none to choose while the brainstorm is not set up. */
export interface BrainstormModelChoiceDto extends ModelChoiceDto {
  readonly setUp: boolean;
}

/** The model defaults of Settings (spec 048). */
export interface ModelSettingsDto {
  readonly claude: ModelChoiceDto;
  readonly pi: ModelChoiceDto;
  readonly missions: ModelChoiceDto;
  readonly brainstorm: BrainstormModelChoiceDto;
}
