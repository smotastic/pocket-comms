import { ImageThumb, Markdown, Text } from '@smotastic/pocket-design';
import { MISSING } from './AttachedImages.js';
import type { ConversationView } from './comms-client.js';
import { QuestionCard, type QuestionAnswering } from './QuestionCard.js';
import { ToolLine } from './ToolLine.js';
import { UserMessage } from './UserMessage.js';

export type ToolEntry = Extract<ConversationView['entries'][number], { readonly type: 'tool' }>;

/** Where a tool line leads, when it leads somewhere, and a note on what it started. */
export interface ToolLink {
  readonly href?: string;
  readonly hint?: string;
}

// A call that asked the owner questions waits while pending and failed when they never answered.
const QUESTION_STATES = { pending: 'waiting', ok: 'answered', error: 'unanswered' } as const;

/**
 * A conversation's entries as a chat. `linkOf` makes a tool call a link, such as a delegation to
 * the subagent it started; `answering` makes the waiting question call `call` answerable.
 */
export const ConversationEntries = ({
  conversation,
  failed,
  imageUrl,
  linkOf = () => undefined,
  answering,
}: {
  readonly conversation: ConversationView | undefined;
  /** Where an attached image of a prompt is served (spec 014). */
  readonly imageUrl: (id: string) => string;
  /** The session cannot be read, such as before the agent's first prompt. */
  readonly failed: boolean;
  readonly linkOf?: (entry: ToolEntry) => ToolLink | undefined;
  readonly answering?: QuestionAnswering & { readonly call: string };
}) => {
  if (conversation === undefined) {
    return (
      <Text tone="muted">{failed ? 'No conversation yet.' : 'Loading the conversation…'}</Text>
    );
  }
  if (conversation.entries.length === 0) return <Text tone="muted">Nothing was said yet.</Text>;
  return (
    <>
      {conversation.entries.map((entry) => {
        switch (entry.type) {
          case 'user':
            return (
              <UserMessage
                key={entry.id}
                text={entry.text}
                {...(entry.images === undefined || entry.images.length === 0
                  ? {}
                  : {
                      attachments: entry.images.map((id, index) => (
                        <ImageThumb
                          key={id}
                          label={`Image ${index + 1}`}
                          src={imageUrl(id)}
                          href={imageUrl(id)}
                          missingText={MISSING}
                        />
                      )),
                    })}
              />
            );
          case 'assistant':
            return <Markdown key={entry.id} text={entry.text} />;
          case 'tool':
            if (entry.questions !== undefined) {
              return (
                <QuestionCard
                  key={entry.id}
                  questions={entry.questions.map(
                    ({ header, text, answer, options, multiple, previews }) => ({
                      text,
                      ...(header === undefined ? {} : { header }),
                      ...(answer === undefined ? {} : { answer }),
                      ...(options === undefined ? {} : { options }),
                      ...(multiple === undefined ? {} : { multiple }),
                      ...(previews === undefined ? {} : { previews }),
                    }),
                  )}
                  state={QUESTION_STATES[entry.outcome]}
                  {...(answering?.call === entry.id ? { answering } : {})}
                />
              );
            }
            return (
              <ToolLine
                key={entry.id}
                verb={entry.verb}
                {...(entry.target === undefined ? {} : { target: entry.target })}
                {...(entry.added === undefined ? {} : { added: entry.added })}
                {...(entry.removed === undefined ? {} : { removed: entry.removed })}
                outcome={entry.outcome}
                {...linkOf(entry)}
              />
            );
        }
      })}
    </>
  );
};
