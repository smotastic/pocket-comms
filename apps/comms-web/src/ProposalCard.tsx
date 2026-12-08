import {
  Alert,
  Button,
  Card,
  Inline,
  Input,
  Link,
  Select,
  Stack,
  Tag,
  Text,
  TextArea,
} from '@smotastic/pocket-design';
import { useReloadHold } from '@smotastic/pocket-design/update';
import { useState } from 'react';
import {
  LanePicker,
  missionLane,
  type LaneSuggestionView,
  type ProposalLane,
} from './LanePicker.js';
import { ProposalAttachedImages, ImageChoice, type BrainstormImage } from './ProposalImages.js';

/** An issue as the proposal proposes it: the planet by its name, the title and the body. */
export type ProposedIssue = {
  readonly planet: string;
  readonly title: string;
  readonly body: string;
};

export type ProposalCardProps = ProposedIssue & {
  /**
   * `open` until the owner decides; then the created issue, or `discarded`. `attaching` while the
   * created issue's images are not all attached.
   */
  readonly state:
    | { readonly _tag: 'open' }
    | { readonly _tag: 'created'; readonly number: number; readonly url: string }
    | { readonly _tag: 'discarded' }
    | { readonly _tag: 'attaching'; readonly number: number; readonly url: string };
  /** The planets the owner may choose from, by name; the proposed one is offered too. */
  readonly planets: ReadonlyArray<string>;
  /** The images of the brainstorm the owner may choose from. */
  readonly images?: ReadonlyArray<BrainstormImage>;
  /** The chosen images by id: the ones Pi named while open, the owner's choice afterwards. */
  readonly chosen?: ReadonlyArray<string>;
  /** The chosen images that are attached to the issue on its forge. */
  readonly attached?: ReadonlyArray<{ readonly image: string }>;
  /**
   * Called with the issue as the owner edited it and the chosen images; while `attaching`, it
   * retries the images.
   */
  /** Pi's lane and its reason; the picker starts there (spec 035). */
  readonly suggestedLane?: LaneSuggestionView | undefined;
  /** After the decision: whether the issue went on a mission, and why not. */
  readonly mission?: string | undefined;
  readonly onCreate: (
    issue: ProposedIssue,
    images: ReadonlyArray<string>,
    lane?: 'hop' | 'full-flight',
  ) => void;
  readonly onDiscard: () => void;
  /** While `attaching`: finish with the images attached so far. */
  readonly onFinishWithout?: () => void;
  /** The decision is on its way, or the brainstorm takes none now: the actions are off. */
  readonly busy?: boolean;
  /** Why the last decision failed; the card stays open. */
  readonly error?: string;
};

/**
 * An issue Pi proposes. While it is open the owner edits the planet, the title and the body, and
 * creates or discards it; afterwards it shows the outcome.
 */
export const ProposalCard = ({
  planet,
  title,
  body,
  state,
  planets,
  images = [],
  chosen = [],
  attached = [],
  onCreate,
  onDiscard,
  onFinishWithout,
  busy = false,
  error,
  suggestedLane,
  mission,
}: ProposalCardProps) => {
  const [issue, setIssue] = useState<ProposedIssue>({ planet, title, body });
  useReloadHold(issue.planet !== planet || issue.title !== title || issue.body !== body);
  const [lane, setLane] = useState<ProposalLane>(suggestedLane?.lane ?? 'none');
  // A image the app no longer keeps cannot go along (spec 023, requirement 10).
  const [choice, setChoice] = useState<ReadonlyArray<string>>(() =>
    chosen.filter((id) => images.some((image) => image.id === id && image.available)),
  );

  if (state._tag === 'attaching') {
    return (
      <section aria-label={`Proposed issue: ${title}`}>
        <Card>
          <Stack gap="sm">
            <Inline gap="sm">
              <Tag>{planet}</Tag>
              <Link href={state.url} external>
                Issue #{state.number} created
              </Link>
            </Inline>
            <Text>{title}</Text>
            <Text tone="muted" size="sm">
              Its images are not attached yet.
            </Text>
            <ProposalAttachedImages images={images} attached={attached} />
            {error === undefined ? null : <Alert>{error}</Alert>}
            <Inline gap="sm" justify="end">
              <Button variant="secondary" disabled={busy} onClick={onFinishWithout}>
                Finish without them
              </Button>
              <Button disabled={busy} onClick={() => onCreate({ planet, title, body }, chosen)}>
                Retry
              </Button>
            </Inline>
          </Stack>
        </Card>
      </section>
    );
  }

  if (state._tag !== 'open') {
    return (
      <section aria-label={`Proposed issue: ${title}`}>
        <Card>
          <Stack gap="xs">
            <Inline gap="sm">
              <Tag>{planet}</Tag>
              {state._tag === 'created' ? (
                <Link href={state.url} external>
                  Issue #{state.number}
                </Link>
              ) : (
                <Text as="span" tone="muted" size="sm">
                  Discarded
                </Text>
              )}
            </Inline>
            <Text>{title}</Text>
            {mission === undefined ? null : <Text size="sm">{mission}</Text>}
            <ProposalAttachedImages images={images} attached={attached} />
          </Stack>
        </Card>
      </section>
    );
  }

  const names = [...new Set([planet, ...planets])];
  return (
    <section aria-label={`Proposed issue: ${title}`}>
      <Card>
        <Stack gap="sm">
          <Text tone="muted" size="sm">
            Proposed issue
          </Text>
          <Select
            label="Planet"
            value={issue.planet}
            onChange={(value) => setIssue({ ...issue, planet: value })}
          >
            {names.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
          <Input
            label="Title"
            value={issue.title}
            onChange={(event) => setIssue({ ...issue, title: event.target.value })}
          />
          <TextArea
            label="Body"
            rows={6}
            value={issue.body}
            onChange={(event) => setIssue({ ...issue, body: event.target.value })}
          />
          <ImageChoice images={images} chosen={choice} onChange={setChoice} disabled={busy} />
          <LanePicker value={lane} suggestion={suggestedLane} onChange={setLane} />
          {error === undefined ? null : <Alert>{error}</Alert>}
          <Inline gap="sm" justify="end">
            <Button variant="secondary" disabled={busy} onClick={onDiscard}>
              Discard
            </Button>
            <Button disabled={busy} onClick={() => onCreate(issue, choice, missionLane(lane))}>
              Create issue
            </Button>
          </Inline>
        </Stack>
      </Card>
    </section>
  );
};
