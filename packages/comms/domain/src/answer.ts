import * as Result from 'effect/Result';
import { promptExcerpt } from './activity.js';
import { InvalidInputError } from './errors.js';
import { MAX_TYPED_LENGTH, parseTyped, type DialogKey } from './input.js';
import type { Question } from './conversation.js';

// Claude's question dialog, as of Claude Code v2.1.323: each question is a tab and the dialog
// opens on the first. A single choice's digit chooses its option and moves on, unless its options
// show previews: then the digit moves to the option and Enter chooses it. A multiple
// choice's digit toggles its option and `right` moves on. One single-choice question is
// submitted once chosen; any other call ends on a review whose option 1 submits it.
//
// Below the N options of a question without previews come `N+1. Type something` and
// `N+2. Chat about this` (spec 049). A single choice's Type something digit moves to the row,
// typed text fills it and Enter chooses it. A multiple choice's digit only toggles, so the keys
// move down to the row, the text fills and checks it, Tab moves on to the tab's Submit row and
// Enter leaves the tab. Chat about this ends the call at once; below options with previews it
// has no digit and is reached by moving down past them.
//
// Claude Code v2.1.355 draws the dialog anew, as "Ask", and takes the same keys but for these: a
// lone multiple choice has no review, so Enter on its Submit row submits it; there is no Chat about
// this, and Escape ends the call in its place; options never show previews. A session keeps the
// dialog of the version that started it, so both are answered.

/** Which dialog Claude shows: the one with Chat about this, or the newer Ask dialog without it. */
export type DialogLook = 'chat' | 'ask';

/** The digits of the dialog's rows, in order: four options, Type something and Chat about this. */
const DIGITS: ReadonlyArray<DialogKey> = ['1', '2', '3', '4', '5', '6'];

/** Claude offers at most four options. */
const MAX_OPTIONS = 4;

/** One step of answering a dialog: keys to press, or text to type into it. */
export type DialogStep = { readonly keys: ReadonlyArray<DialogKey> } | { readonly text: string };

const invalid = (message: string) =>
  Result.fail(new InvalidInputError({ issues: [{ field: 'answers', message }] }));

const optionsOf = (question: Question) => question.options ?? [];

const checkChosen = (
  question: Question,
  chosen: ReadonlyArray<number>,
  ownAnswer: boolean,
): Result.Result<void, InvalidInputError> => {
  const options = optionsOf(question);
  if (options.length === 0) return invalid(`"${question.text}" offers no options to choose.`);
  if (chosen.length === 0 && !ownAnswer) return invalid(`Choose an option for "${question.text}".`);
  if (question.multiple !== true && chosen.length > 1) {
    return invalid(`Choose only one option for "${question.text}".`);
  }
  if (!chosen.every((index) => Number.isInteger(index) && index >= 0 && index < options.length)) {
    return invalid(`"${question.text}" has no such option.`);
  }
  if (new Set(chosen).size !== chosen.length) {
    return invalid(`Choose each option of "${question.text}" once.`);
  }
  if (chosen.some((index) => index >= MAX_OPTIONS)) {
    return invalid(`"${question.text}" has more options than the app can choose.`);
  }
  return Result.succeed(undefined);
};

// The own answer of a question as it is typed: none when blank, refused where the dialog offers
// no Type something row or a single choice has an option too.
const ownAnswerOf = (
  question: Question,
  chosen: ReadonlyArray<number>,
  text: string | undefined,
): Result.Result<string | undefined, InvalidInputError> => {
  if (text === undefined || text.trim() === '') return Result.succeed(undefined);
  if (question.previews === true) return invalid(`"${question.text}" takes no own answer.`);
  if (question.multiple !== true && chosen.length > 0) {
    return invalid(`Choose an option or write your own answer for "${question.text}", not both.`);
  }
  if (optionsOf(question).length > MAX_OPTIONS) {
    return invalid(`"${question.text}" has more options than the app can choose.`);
  }
  const typed = parseTyped(text);
  if (Result.isSuccess(typed)) return typed;
  return invalid(
    typed.failure.issues[0]?.message === 'Write an answer first.'
      ? `Write your own answer for "${question.text}" in words.`
      : `The own answer for "${question.text}" is longer than ${MAX_TYPED_LENGTH} characters.`,
  );
};

// Steps with neighbouring keys merged into one step.
const stepList = () => {
  const steps: Array<DialogStep> = [];
  return {
    steps,
    press: (...keys: ReadonlyArray<DialogKey>) => {
      if (keys.length === 0) return;
      const last = steps.at(-1);
      if (last !== undefined && 'keys' in last)
        steps[steps.length - 1] = { keys: [...last.keys, ...keys] };
      else steps.push({ keys });
    },
    type: (text: string) => steps.push({ text }),
  };
};

const digitOf = (row: number): DialogKey => DIGITS[row] ?? '1';

/**
 * The steps that answer a fresh dialog with the chosen options' indexes, one list per question,
 * and each question's own answer (`texts`, one per question, empty for none), and submit it.
 * `look` is the dialog on the screen (`dialogLook`).
 */
export const answerSteps = (
  questions: ReadonlyArray<Question>,
  answers: ReadonlyArray<ReadonlyArray<number>>,
  texts: ReadonlyArray<string> = [],
  look: DialogLook = 'chat',
): Result.Result<ReadonlyArray<DialogStep>, InvalidInputError> => {
  if (answers.length !== questions.length) {
    return invalid(
      questions.length === 1
        ? 'Answer the question.'
        : `Answer each of the ${questions.length} questions.`,
    );
  }
  if (texts.length !== 0 && texts.length !== questions.length) {
    return invalid('Give one own answer per question, empty for none.');
  }
  const lone = questions.length === 1;
  const { steps, press, type } = stepList();
  for (const [index, question] of questions.entries()) {
    const chosen = answers[index] ?? [];
    const own = ownAnswerOf(question, chosen, texts[index]);
    if (Result.isFailure(own)) return Result.fail(own.failure);
    const checked = checkChosen(question, chosen, own.success !== undefined);
    if (Result.isFailure(checked)) return Result.fail(checked.failure);
    const options = optionsOf(question).length;
    press(...chosen.map(digitOf));
    if (question.multiple === true) {
      if (own.success === undefined) {
        press('right');
        if (lone && look === 'ask') press('enter');
      } else {
        press(...Array.from({ length: options }, (): DialogKey => 'down'));
        type(own.success);
        press('tab', 'enter');
      }
    } else if (own.success !== undefined) {
      press(digitOf(options));
      type(own.success);
      press('enter');
    } else if (question.previews === true) press('enter');
  }
  const submitsAtOnce = lone && (look === 'ask' || questions[0]?.multiple !== true);
  if (!submitsAtOnce) press('1');
  return Result.succeed(steps);
};

/**
 * The keys that choose Chat about this in a fresh dialog: below the first question's options, by
 * its digit, or past options with previews and Enter. The Ask dialog has no such row: Escape ends
 * the call there, and Claude waits for the owner's message all the same.
 */
export const chatKeys = (
  questions: ReadonlyArray<Question>,
  look: DialogLook = 'chat',
): Result.Result<ReadonlyArray<DialogKey>, InvalidInputError> => {
  const first = questions[0];
  if (first === undefined) return invalid('Answer the question.');
  const options = optionsOf(first).length;
  if (options === 0) return invalid(`"${first.text}" offers no options to choose.`);
  if (options > MAX_OPTIONS) {
    return invalid(`"${first.text}" has more options than the app can choose.`);
  }
  if (look === 'ask') return Result.succeed(['esc']);
  return Result.succeed(
    first.previews === true
      ? [...Array.from({ length: options }, (): DialogKey => 'down'), 'enter']
      : [digitOf(options + 1)],
  );
};

// The Ask dialog heads a lone question `Ask · Header`, several `Ask  Header ✔   Header   Submit`.
const ASK_ROW = /^\s*Ask(?:\s+·\s|\s{2,}\S)/u;
const TAB_ROW = new RegExp(`^\\s*(?:←\\s+)?[☐☒]|${ASK_ROW.source}`, 'u');
const CHECKED_OPTION = /^\s*(?:❯\s*)?\d+\.\s+\[✔\]/u;
// Claude draws a bar before a question's lines and boxes around previews; neither is its text.
const withoutSpace = (text: string) => text.replace(/[\s\u2500-\u257f]+/gu, '');
// Herdr reads the screen with its escape sequences: colours (CSI) and links (OSC).
const ESCAPES =
  // eslint-disable-next-line no-control-regex -- the escape sequences are what is removed.
  /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-_]/gu;

const FIRST_OPTION = /^\s*(?:❯\s*)?1\.\s/u;

// The index of the last line that matches, or -1.
const lastIndexOf = (lines: ReadonlyArray<string>, pattern: RegExp) => {
  const fromEnd = [...lines].reverse().findIndex((line) => pattern.test(line));
  return fromEnd === -1 ? -1 : lines.length - 1 - fromEnd;
};

// A question taller than the screen pushes the tabs and its start off the top, and Claude keeps no
// history of its dialog: the question then fills the screen from its first row and shows its end
// above the options. Without the tabs the shown question is told apart only by that end, so an end
// another question of the call shares does not count.
const showsEndOf = (lines: ReadonlyArray<string>, questions: ReadonlyArray<Question>): boolean => {
  const options = lastIndexOf(lines, FIRST_OPTION);
  if (options <= 0 || withoutSpace(lines[0] ?? '') === '') return false;
  const shown = withoutSpace(lines.slice(0, options).join(''));
  const ends = questions.map((question) => withoutSpace(question.text).endsWith(shown));
  return ends[0] === true && ends.filter(Boolean).length === 1;
};

// Claude cuts a question too tall for the dialog and ends what it shows with an ellipsis: that start
// counts when the question begins with it.
const showsStartOf = (dialog: ReadonlyArray<string>, question: Question): boolean => {
  const options = lastIndexOf(dialog, FIRST_OPTION);
  if (options <= 0) return false;
  const shown = withoutSpace(dialog.slice(1, options).join(''));
  if (!shown.endsWith('…')) return false;
  const start = shown.slice(0, -1);
  return start !== '' && withoutSpace(question.text).startsWith(start);
};

const isAnswered = (tabRow: string) =>
  tabRow.includes('☒') || (ASK_ROW.test(tabRow) && tabRow.includes('✔'));

/**
 * Whether the screen ends in the dialog of these questions, still fresh: nothing answered, not the
 * review, and the first question shown, its start when Claude cuts it short, or its end when it does
 * not fit on the screen. The dialog wraps its text, so spaces and box drawing do not count.
 */
export const showsQuestion = (screen: string, questions: ReadonlyArray<Question>): boolean => {
  const first = questions[0];
  if (first === undefined) return false;
  const lines = screen.replace(ESCAPES, '').split('\n');
  const tabRow = lastIndexOf(lines, TAB_ROW);
  const dialog = tabRow === -1 ? lines : lines.slice(tabRow);
  // The question may hold a checked line of its own, so only the options count.
  const rows = dialog.slice(Math.max(0, lastIndexOf(dialog, FIRST_OPTION)));
  if (rows.some((line) => CHECKED_OPTION.test(line))) return false;
  if (tabRow === -1) return showsEndOf(lines, questions);
  return (
    !isAnswered(lines[tabRow] ?? '') &&
    !dialog.join('\n').includes('Review your answers') &&
    (withoutSpace(dialog.join('\n')).includes(withoutSpace(first.text)) ||
      showsStartOf(dialog, first))
  );
};

const rowPattern = (digit: number | undefined, label: string) =>
  new RegExp(
    `^\\s*(?:❯\\s*)?${digit === undefined ? '' : `${digit}\\.\\s+`}(?:\\[.\\]\\s+)?${label}`,
    'u',
  );

// The lines from the dialog's tabs on, or the whole screen when its top is cut off.
const dialogLines = (screen: string): ReadonlyArray<string> => {
  const lines = screen.replace(ESCAPES, '').split('\n');
  const tabRow = lastIndexOf(lines, TAB_ROW);
  return tabRow === -1 ? lines : lines.slice(tabRow);
};

/**
 * Which dialog the screen shows for these questions, by its heading or, when a tall question pushes
 * that off the screen, by its row for an own answer.
 */
export const dialogLook = (screen: string, questions: ReadonlyArray<Question>): DialogLook => {
  const dialog = dialogLines(screen);
  const first = questions[0];
  const ownRow = rowPattern(
    first === undefined ? undefined : optionsOf(first).length + 1,
    'Type something else',
  );
  return ASK_ROW.test(dialog[0] ?? '') || dialog.some((line) => ownRow.test(line)) ? 'ask' : 'chat';
};

/**
 * Whether the dialog on the screen shows the rows below the first question's options where the
 * call puts them: `N+1. Type something` and `N+2. Chat about this`, or, below options with previews, Chat
 * about this without a digit and no Type something. The Ask dialog has only `N+1. Type something else`.
 */
export const showsDialogRows = (screen: string, questions: ReadonlyArray<Question>): boolean => {
  const question = questions[0];
  if (question === undefined) return false;
  const dialog = dialogLines(screen);
  const shows = (pattern: RegExp) => dialog.some((line) => pattern.test(line));
  const options = optionsOf(question).length;
  if (dialogLook(screen, questions) === 'ask') {
    return shows(rowPattern(options + 1, 'Type something else'));
  }
  return question.previews === true
    ? shows(rowPattern(undefined, 'Chat about this')) &&
        !shows(rowPattern(undefined, '(?:\\d+\\.\\s+)?(?:\\[.\\]\\s+)?Type something'))
    : shows(rowPattern(options + 1, 'Type something')) &&
        shows(rowPattern(options + 2, 'Chat about this'));
};

// An own answer as it is typed, or none.
const typedOrNone = (text: string | undefined): ReadonlyArray<string> => {
  const typed = parseTyped(text ?? '');
  return Result.isSuccess(typed) ? [typed.success] : [];
};

/**
 * The answers for the timeline, as Claude records them: each question's chosen labels and own
 * answer joined with ", ", the questions with "; ".
 */
export const answerExcerpt = (
  questions: ReadonlyArray<Question>,
  answers: ReadonlyArray<ReadonlyArray<number>>,
  texts: ReadonlyArray<string> = [],
): string =>
  promptExcerpt(
    questions
      .map((question, index) =>
        [
          ...(answers[index] ?? []).map((option) => question.options?.[option]?.label ?? ''),
          ...typedOrNone(texts[index]),
        ].join(', '),
      )
      .join('; '),
  );
