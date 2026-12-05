import * as Result from 'effect/Result';
import { promptExcerpt } from './activity.js';
import { InvalidInputError } from './errors.js';
import type { DialogKey } from './input.js';
import type { Question } from './conversation.js';

// Claude's question dialog, as of Claude Code v2.1.323: each question is a tab and the dialog
// opens on the first. A single choice's digit chooses its option and moves on, unless its options
// show previews: then the digit moves to the option and Enter chooses it. A multiple
// choice's digit toggles its option and `right` moves on. One single-choice question is
// submitted once chosen; any other call ends on a review whose option 1 submits it.

/** The digits of a question's options, in order; Claude offers at most four. */
const DIGITS: ReadonlyArray<DialogKey> = ['1', '2', '3', '4'];

const invalid = (message: string) =>
  Result.fail(new InvalidInputError({ issues: [{ field: 'answers', message }] }));

const checkChosen = (
  question: Question,
  chosen: ReadonlyArray<number>,
): Result.Result<void, InvalidInputError> => {
  const options = question.options ?? [];
  if (options.length === 0) return invalid(`"${question.text}" offers no options to choose.`);
  if (chosen.length === 0) return invalid(`Choose an option for "${question.text}".`);
  if (question.multiple !== true && chosen.length > 1) {
    return invalid(`Choose only one option for "${question.text}".`);
  }
  if (!chosen.every((index) => Number.isInteger(index) && index >= 0 && index < options.length)) {
    return invalid(`"${question.text}" has no such option.`);
  }
  if (new Set(chosen).size !== chosen.length) {
    return invalid(`Choose each option of "${question.text}" once.`);
  }
  if (chosen.some((index) => index >= DIGITS.length)) {
    return invalid(`"${question.text}" has more options than the app can choose.`);
  }
  return Result.succeed(undefined);
};

/**
 * The keys that answer a fresh dialog with the chosen options' indexes, one list per question,
 * and submit it.
 */
export const answerKeys = (
  questions: ReadonlyArray<Question>,
  answers: ReadonlyArray<ReadonlyArray<number>>,
): Result.Result<ReadonlyArray<DialogKey>, InvalidInputError> => {
  if (answers.length !== questions.length) {
    return invalid(
      questions.length === 1
        ? 'Answer the question.'
        : `Answer each of the ${questions.length} questions.`,
    );
  }
  const keys: Array<DialogKey> = [];
  for (const [index, question] of questions.entries()) {
    const chosen = answers[index] ?? [];
    const checked = checkChosen(question, chosen);
    if (Result.isFailure(checked)) return Result.fail(checked.failure);
    keys.push(...chosen.flatMap((option) => DIGITS[option] ?? []));
    if (question.multiple === true) keys.push('right');
    else if (question.previews === true) keys.push('enter');
  }
  const submitsAtOnce = questions.length === 1 && questions[0]?.multiple !== true;
  if (!submitsAtOnce) keys.push('1');
  return Result.succeed(keys);
};

const TAB_ROW = /^\s*(?:←\s+)?[☐☒]/u;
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

/**
 * Whether the screen ends in the dialog of these questions, still fresh: no tab answered, not the
 * review, and the first question shown, its start when Claude cuts it short, or its end when it does
 * not fit on the screen. The dialog wraps its text, so spaces and box drawing do not count.
 */
export const showsQuestion = (screen: string, questions: ReadonlyArray<Question>): boolean => {
  const first = questions[0];
  if (first === undefined) return false;
  const lines = screen.replace(ESCAPES, '').split('\n');
  const tabRow = lastIndexOf(lines, TAB_ROW);
  if (tabRow === -1) return showsEndOf(lines, questions);
  const dialog = lines.slice(tabRow);
  return (
    !(lines[tabRow] ?? '').includes('☒') &&
    !dialog.join('\n').includes('Review your answers') &&
    (withoutSpace(dialog.join('\n')).includes(withoutSpace(first.text)) ||
      showsStartOf(dialog, first))
  );
};

/** The chosen labels for the timeline: each question's joined with ", ", the questions with "; ". */
export const answerExcerpt = (
  questions: ReadonlyArray<Question>,
  answers: ReadonlyArray<ReadonlyArray<number>>,
): string =>
  promptExcerpt(
    questions
      .map((question, index) =>
        (answers[index] ?? []).map((option) => question.options?.[option]?.label ?? '').join(', '),
      )
      .join('; '),
  );
