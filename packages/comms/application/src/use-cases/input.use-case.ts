import {
  activitySubject,
  answerExcerpt,
  answerSteps,
  chatKeys,
  parseKeys,
  parsePrompt,
  parseTyped,
  promptExcerpt,
  promptWithImages,
  showsDialogRows,
  showsQuestion,
  conversationFormatOf,
} from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { MultiplexerUnavailableError, QuestionNotWaitingError } from '../errors.js';
import { MultiplexerOutbound } from '../ports/multiplexer.outbound.port.js';
import { ConversationOutbound } from '../ports/conversation.outbound.port.js';
import { makeRecordActivity } from './activity-log.js';
import { makeLoadAgents, sourceOf } from './agents.js';
import { makeImagePaths } from './image-paths.js';

// Commands go to the agent's pane id: the name may move to another agent between the lookup and
// the command, the pane id does not. What Herdr took goes into the activity timeline.

export const makeInput = Effect.gen(function* () {
  const herdrOutbound = yield* MultiplexerOutbound;
  const conversationOutbound = yield* ConversationOutbound;
  const { find } = yield* makeLoadAgents;
  const { imagePaths } = yield* makeImagePaths;
  const { record } = yield* makeRecordActivity;

  const screen = Effect.fn('Input.screen')(function* (ref: string) {
    const { agent } = yield* find(ref);
    return yield* herdrOutbound.readScreen(agent.paneId);
  });

  // The images go to the agent as paths after the text (spec 014, requirement 8).
  const prompt = Effect.fn('Input.prompt')(function* (
    ref: string,
    text: string,
    imageIds: ReadonlyArray<string> = [],
  ) {
    const parsed = yield* Effect.fromResult(parsePrompt(text, imageIds.length));
    const paths = yield* imagePaths(imageIds);
    const { agent, workspace } = yield* find(ref);
    // A multiplexer that did not answer may still deliver the prompt, so a retry could send it twice.
    yield* herdrOutbound.prompt(agent.paneId, promptWithImages(parsed, paths)).pipe(
      Effect.mapError((error) =>
        error._tag === 'MultiplexerUnavailableError'
          ? new MultiplexerUnavailableError({
              reason: `The prompt may have arrived: ${error.reason} Read the conversation before you send it again.`,
            })
          : error,
      ),
    );
    yield* record([
      {
        type: 'prompt',
        excerpt: promptExcerpt(parsed),
        images: imageIds.length,
        agent: activitySubject(agent, workspace),
      },
    ]);
  });

  const sendKeys = Effect.fn('Input.sendKeys')(function* (
    ref: string,
    keys: ReadonlyArray<string>,
  ) {
    const parsed = yield* Effect.fromResult(parseKeys(keys));
    const { agent, workspace } = yield* find(ref);
    yield* herdrOutbound.sendKeys(agent.paneId, parsed);
    yield* record([{ type: 'keys', keys: parsed, agent: activitySubject(agent, workspace) }]);
  });

  // Typing never presses Enter: the owner submits the dialog with the key.
  const type = Effect.fn('Input.type')(function* (ref: string, text: string) {
    const parsed = yield* Effect.fromResult(parseTyped(text));
    const { agent, workspace } = yield* find(ref);
    yield* herdrOutbound.typeText(agent.paneId, parsed);
    yield* record([
      { type: 'typed', excerpt: promptExcerpt(parsed), agent: activitySubject(agent, workspace) },
    ]);
  });

  // The keys answer a fresh dialog of this very call, so each check reads the session file and the
  // screen again: a question answered at the terminal or moved on is refused, and nothing is
  // pressed. Herdr's status does not count: it shows an agent whose question waits as done.
  const pendingCall = Effect.fn('Input.pendingCall')(function* (ref: string, call: string) {
    const { agent, workspace } = yield* find(ref);
    const notWaiting = (reason: string) =>
      Effect.fail(new QuestionNotWaitingError({ ref, reason }));
    const source = sourceOf(agent);
    if (conversationFormatOf(agent) !== 'claude' || Option.isNone(source)) {
      return yield* notWaiting('Only a Claude agent asks questions the app can answer.');
    }
    const { entries } = yield* conversationOutbound
      .read(source.value)
      .pipe(Effect.catchTag('ConversationUnavailableError', (error) => notWaiting(error.reason)));
    const latest = entries.at(-1);
    if (
      latest?.type !== 'tool' ||
      latest.id !== call ||
      latest.questions === undefined ||
      latest.outcome !== 'pending'
    ) {
      return yield* notWaiting('This question was answered or moved on.');
    }
    const questions = latest.questions;
    // Read only once the request fits the call, so a refused request reads no screen.
    const checkScreen = (needsRows: boolean) =>
      herdrOutbound
        .readScreen(agent.paneId)
        .pipe(
          Effect.flatMap((screen) =>
            !showsQuestion(screen, questions)
              ? notWaiting("The agent's screen does not show this question.")
              : needsRows && !showsDialogRows(screen, questions)
                ? notWaiting(
                    "The agent's screen does not show Type something and Chat about this where expected.",
                  )
                : Effect.void,
          ),
        );
    return { agent, subject: activitySubject(agent, workspace), questions, checkScreen };
  });

  const answer = Effect.fn('Input.answer')(function* (
    ref: string,
    call: string,
    answers: ReadonlyArray<ReadonlyArray<number>>,
    texts: ReadonlyArray<string> = [],
  ) {
    const { agent, subject, questions, checkScreen } = yield* pendingCall(ref, call);
    const steps = yield* Effect.fromResult(answerSteps(questions, answers, texts));
    // An own answer goes to a row the call only implies, so the screen must show it there.
    yield* checkScreen(steps.some((step) => 'text' in step));
    // Each step finishes before the next, so typed text never overtakes the keys before it.
    yield* Effect.forEach(
      steps,
      (step) =>
        'keys' in step
          ? herdrOutbound.sendKeys(agent.paneId, step.keys)
          : herdrOutbound.typeText(agent.paneId, step.text),
      { discard: true },
    );
    yield* record([
      { type: 'answered', excerpt: answerExcerpt(questions, answers, texts), agent: subject },
    ]);
  });

  // Chat about this ends the call unanswered; Claude then waits for the owner's message.
  const chat = Effect.fn('Input.chat')(function* (ref: string, call: string) {
    const { agent, subject, questions, checkScreen } = yield* pendingCall(ref, call);
    const keys = yield* Effect.fromResult(chatKeys(questions));
    yield* checkScreen(true);
    yield* herdrOutbound.sendKeys(agent.paneId, keys);
    yield* record([{ type: 'chatted', agent: subject }]);
  });

  return { screen, prompt, type, sendKeys, answer, chat };
});
