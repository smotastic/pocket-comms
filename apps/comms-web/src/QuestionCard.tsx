import {
  Alert,
  Button,
  Card,
  ChoiceList,
  Input,
  List,
  ListItem,
  Stack,
  Tag,
  Text,
} from '@smotastic/pocket-design';

export type QuestionCardQuestion = {
  /** A short label of the question, such as "Stack". */
  readonly header?: string;
  readonly text: string;
  /** The chosen answer, when known. */
  readonly answer?: string;
  /** The options offered, in order, when known. */
  readonly options?: ReadonlyArray<{ readonly label: string; readonly description?: string }>;
  /** Several options may be chosen. */
  readonly multiple?: boolean;
  /** The options show previews, so Claude offers no own answer. */
  readonly previews?: boolean;
};

/** What the owner chose so far in a question the app can answer, and how the send went. */
export type QuestionAnswering = {
  /** The chosen options' indexes, one list per question. */
  readonly chosen: ReadonlyArray<ReadonlyArray<number>>;
  /** The own answers, one per question, empty for none. */
  readonly texts: ReadonlyArray<string>;
  /** One question's new options and own answer. */
  readonly onChange: (question: number, chosen: ReadonlyArray<number>, text: string) => void;
  readonly onSend: () => void;
  readonly sending: boolean;
  /** The answers reached the agent; the card shows them until the session records them. */
  readonly sent: boolean;
  /** Chooses Chat about this instead of answering. */
  readonly onChat: () => void;
  readonly chatting: boolean;
  /** Chat about this reached the agent. */
  readonly chatted: boolean;
  readonly error?: string;
};

const STATE_LABELS = { waiting: 'Waiting for your answer', unanswered: 'Not answered' } as const;

const Header = ({ question }: { readonly question: QuestionCardQuestion }) =>
  question.header === undefined ? null : <Tag>{question.header}</Tag>;

const Answer = ({ text }: { readonly text: string }) => (
  <Text>
    <Text as="span" tone="muted">
      Answer:
    </Text>{' '}
    {text}
  </Text>
);

const sentAnswer = (question: QuestionCardQuestion, chosen: ReadonlyArray<number>, text: string) =>
  [
    ...chosen.map((index) => question.options?.[index]?.label ?? ''),
    ...(text.trim() === '' ? [] : [text.trim()]),
  ].join(', ');

const CHAT_NOTE =
  'Your choices are not sent. Claude stops the questions and waits for your message.';

// The options of each question to choose from, with an own answer where Claude offers one, and
// one send for all of them, so a mis-tap never leaves the agent's dialog half answered. A single
// choice takes an option or an own answer: one clears the other.
const Answerable = ({
  questions,
  answering,
}: {
  readonly questions: ReadonlyArray<QuestionCardQuestion>;
  readonly answering: QuestionAnswering;
}) => {
  const chosenOf = (index: number) => answering.chosen[index] ?? [];
  const textOf = (index: number) => answering.texts[index] ?? '';
  const complete = questions.every(
    (_, index) => chosenOf(index).length > 0 || textOf(index).trim() !== '',
  );
  const busy = answering.sending || answering.chatting;
  return (
    <Stack gap="md">
      {questions.map((question, index) => {
        const single = question.multiple !== true;
        return (
          // Questions never move, and two may share a text.
          <Stack gap="xs" key={index}>
            <Header question={question} />
            <ChoiceList
              label={question.text}
              multiple={!single}
              options={(question.options ?? []).map((option, value) => ({
                value: String(value),
                label: option.label,
                ...(option.description === undefined ? {} : { description: option.description }),
              }))}
              value={chosenOf(index).map(String)}
              onChange={(values) =>
                answering.onChange(
                  index,
                  values.map(Number).sort((a, b) => a - b),
                  single && values.length > 0 ? '' : textOf(index),
                )
              }
              isDisabled={busy}
            />
            {question.previews === true ? null : (
              <Input
                label={
                  question.header === undefined
                    ? `Your own answer to question ${index + 1}`
                    : `Your own answer to ${question.header}`
                }
                value={textOf(index)}
                onChange={(event) =>
                  answering.onChange(
                    index,
                    single && event.target.value.trim() !== '' ? [] : chosenOf(index),
                    event.target.value,
                  )
                }
                disabled={busy}
              />
            )}
          </Stack>
        );
      })}
      {answering.error === undefined ? null : <Alert>{answering.error}</Alert>}
      <Button
        onClick={answering.onSend}
        disabled={!complete || answering.chatting}
        pending={answering.sending}
        pendingLabel="Sending answers…"
      >
        Send answers
      </Button>
      <Stack gap="xs">
        <Button
          variant="secondary"
          onClick={answering.onChat}
          disabled={answering.sending}
          pending={answering.chatting}
          pendingLabel="Choosing Chat about this…"
        >
          Chat about this
        </Button>
        <Text tone="muted" size="sm">
          {CHAT_NOTE}
        </Text>
      </Stack>
    </Stack>
  );
};

/**
 * Questions an agent asked the owner, each with its answer once given. With `answering`, the
 * owner chooses the options of a waiting call here and sends them.
 */
export const QuestionCard = ({
  questions,
  state,
  answering,
}: {
  readonly questions: ReadonlyArray<QuestionCardQuestion>;
  /** `waiting` until the owner answers; `unanswered` when they never did. */
  readonly state: 'waiting' | 'answered' | 'unanswered';
  readonly answering?: QuestionAnswering;
}) => {
  if (answering !== undefined && !answering.sent && !answering.chatted) {
    return (
      <Card>
        <Answerable questions={questions} answering={answering} />
      </Card>
    );
  }
  return (
    <Card>
      <Stack gap="sm">
        <List aria-label="Questions">
          {questions.map((question, index) => (
            // Questions never move, and two may share a text.
            <ListItem key={index}>
              <Stack gap="xs">
                <Header question={question} />
                <Text>{question.text}</Text>
                {answering?.sent === true ? (
                  <Answer
                    text={sentAnswer(
                      question,
                      answering.chosen[index] ?? [],
                      answering.texts[index] ?? '',
                    )}
                  />
                ) : answering !== undefined ? null : state !==
                  'answered' ? null : question.answer === undefined ? (
                  <Text tone="muted" size="sm">
                    Answered
                  </Text>
                ) : (
                  <Answer text={question.answer} />
                )}
              </Stack>
            </ListItem>
          ))}
        </List>
        {answering?.chatted === true ? (
          <Text tone="muted" size="sm">
            You chose to chat about this. Write your message below.
          </Text>
        ) : answering !== undefined ? (
          <Tag>Sent</Tag>
        ) : state === 'answered' ? null : (
          <Text tone="muted" size="sm">
            {STATE_LABELS[state]}
          </Text>
        )}
      </Stack>
    </Card>
  );
};
