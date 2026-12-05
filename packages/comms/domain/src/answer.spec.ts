import { describe, expect, it } from '@effect/vitest';
import * as Result from 'effect/Result';
import { answerExcerpt, answerKeys, showsQuestion } from './answer.js';
import { InvalidInputError } from './errors.js';
import type { Question } from './conversation.js';

const single = (text: string, ...labels: ReadonlyArray<string>): Question => ({
  text,
  options: labels.map((label) => ({ label })),
  multiple: false,
});
const multiple = (text: string, ...labels: ReadonlyArray<string>): Question => ({
  ...single(text, ...labels),
  multiple: true,
});

const color = single('Pick a color?', 'Red', 'Green', 'Blue', 'Yellow');
const size = single('Pick a size?', 'Small', 'Large');
const pets = multiple('Which pets?', 'Cat', 'Dog', 'Fish');
const withPreviews: Question = {
  ...single('Pick a color?', 'Red', 'Green', 'Blue'),
  previews: true,
};

const invalid = (message: string) =>
  Result.fail(new InvalidInputError({ issues: [{ field: 'answers', message }] }));

describe('answerKeys', () => {
  // Each sequence answered the call as intended in Claude Code v2.1.323.
  it('chooses the only single choice with its digit, which submits', () => {
    expect(answerKeys([single('Pick a color?', 'Red', 'Green', 'Blue')], [[1]])).toEqual(
      Result.succeed(['2']),
    );
  });

  it('toggles a lone multiple choice, moves on to the review and submits', () => {
    expect(answerKeys([pets], [[0, 2]])).toEqual(Result.succeed(['1', '3', 'right', '1']));
  });

  it('answers two single choices, then submits the review', () => {
    expect(answerKeys([color, size], [[3], [1]])).toEqual(Result.succeed(['4', '2', '1']));
  });

  it('answers a single and a multiple choice, then submits the review', () => {
    expect(answerKeys([color, pets], [[2], [0, 2]])).toEqual(
      Result.succeed(['3', '1', '3', 'right', '1']),
    );
  });

  it('moves to a single choice with previews and chooses it with Enter, which submits', () => {
    expect(answerKeys([withPreviews], [[1]])).toEqual(Result.succeed(['2', 'enter']));
  });

  it('answers a single choice with previews and a multiple choice, then submits the review', () => {
    expect(answerKeys([withPreviews, pets], [[1], [0, 2]])).toEqual(
      Result.succeed(['2', 'enter', '1', '3', 'right', '1']),
    );
  });

  it('refuses answers for a different number of questions', () => {
    expect(answerKeys([color, size], [[0]])).toEqual(invalid('Answer each of the 2 questions.'));
  });

  it('refuses no answers for a single question in the singular', () => {
    expect(answerKeys([color], [])).toEqual(invalid('Answer the question.'));
  });

  it('refuses a question without a chosen option', () => {
    expect(answerKeys([color, pets], [[0], []])).toEqual(
      invalid('Choose an option for "Which pets?".'),
    );
  });

  it('refuses two options for a single choice', () => {
    expect(answerKeys([color], [[0, 1]])).toEqual(
      invalid('Choose only one option for "Pick a color?".'),
    );
  });

  it.each([[[3]], [[-1]], [[0.5]]])('refuses the option %j that the question lacks', (chosen) => {
    expect(answerKeys([pets], [chosen])).toEqual(invalid('"Which pets?" has no such option.'));
  });

  it('refuses the same option twice', () => {
    expect(answerKeys([pets], [[1, 1]])).toEqual(
      invalid('Choose each option of "Which pets?" once.'),
    );
  });

  it('refuses a question whose options are unknown', () => {
    expect(answerKeys([{ text: 'Keep Nx?' }], [[0]])).toEqual(
      invalid('"Keep Nx?" offers no options to choose.'),
    );
  });

  it('refuses an option that has no digit in the dialog', () => {
    const many = single('Pick one?', 'A', 'B', 'C', 'D', 'E');
    expect(answerKeys([many], [[4]])).toEqual(
      invalid('"Pick one?" has more options than the app can choose.'),
    );
  });
});

describe('showsQuestion', () => {
  const dialog = (...lines: ReadonlyArray<string>) =>
    ['⏺ I have a question.', ...lines, 'Enter to select · Esc to cancel'].join('\n');

  it('finds the first question in a fresh dialog, wrapped across lines', () => {
    const question = single('Can you undo an accepted item, even after the page changed?', 'Yes');
    const screen = dialog(
      '←  ☐ Undo  ☐ Language  ✔ Submit  →',
      'Can you undo an accepted item, even',
      'after the page changed?',
      '❯ 1. Yes',
    );

    expect(showsQuestion(screen, [question])).toBe(true);
  });

  it('reads through the colours of the screen', () => {
    const screen = dialog(
      '\u001b[2m←\u001b[0m  \u001b[7m☐ Color\u001b[0m  ✔ Submit  →',
      '\u001b[1mPick a \u001b[36mcolor?\u001b[39m\u001b[0m',
      '\u001b]8;;https://x\u0007❯ 1. Red\u001b]8;;\u0007',
    );

    expect(showsQuestion(screen, [color, pets])).toBe(true);
  });

  it('reads a question behind its bar, with a preview beside the options', () => {
    const question = single(
      'On the phone, how should a markdown table in a page render? (The bug itself — words split letter by letter — gets fixed in every option.)',
      'Cards on phone (Recommended)',
    );
    const screen = dialog(
      '←  ☐ Phone look  ☐ Card title  ☐ Scope  ☐ Where  ✔ Submit  →',
      '',
      '│ On the phone, how should a markdown table in a page render? (The bug itself — words split',
      '│ letter by letter — gets fixed in every option.)',
      '',
      '❯ 1. Cards on phone               ┌──────────────────────────┐',
      '    (Recommended)                 │ ┌──────────────┐         │',
      '  2. Table, no word splits        │ │ Bärenstärke  │         │',
    );

    expect(showsQuestion(screen, [question])).toBe(true);
  });

  it('refuses a dialog with an answered tab', () => {
    const screen = dialog('←  ☒ Color  ☐ Pets  ✔ Submit  →', 'Pick a color?', '❯ 1. Red');

    expect(showsQuestion(screen, [color, pets])).toBe(false);
  });

  it('refuses the review of the answers', () => {
    const screen = dialog('Review your answers', ' ● Pick a color?', '   → Blue');

    expect(showsQuestion(screen, [color])).toBe(false);
  });

  it('refuses a screen with another question', () => {
    const screen = dialog(' ☐ Size', 'Pick a size?', '❯ 1. Small');

    expect(showsQuestion(screen, [color, size])).toBe(false);
  });

  describe('with a question Claude cuts short to fit the screen', () => {
    const summary = single(
      'Is this summary correct?\n\nDECISIONS\n1. Pick several photos at once.\n\nDONE: tests for the picker in the domain, use cases and API; PR merged.',
      'Yes, correct',
    );
    const cut = (...start: ReadonlyArray<string>) =>
      dialog(' ☐ Confirm', '', ...start, '', '❯ 1. Yes, correct', '  2. No, needs a change');

    it('finds the start of the question before the ellipsis', () => {
      const screen = cut(
        '│ Is this summary correct?',
        '│',
        '│ DECISIONS',
        '│ 1. Pick several photos at once.',
        '│',
        '│ DONE: tests for the picker in the domain…',
      );

      expect(showsQuestion(screen, [summary])).toBe(true);
    });

    it('refuses the start of another question', () => {
      const screen = cut('│ Is this plan correct?', '│', '│ DONE: tests…');

      expect(showsQuestion(screen, [summary])).toBe(false);
    });
  });

  describe('with a question taller than the screen', () => {
    const summary = single(
      'Is this summary correct?\n\nDECISIONS\n1. Pick several photos at once.\n2. The editor opens for each photo in turn.\n\nDONE WHEN: tests cover picking 1 and 3 photos. No ADR is needed.',
      'Yes, correct',
    );
    // The tabs and the question's start are above the screen.
    const cut = (...end: ReadonlyArray<string>) =>
      [
        '│ 2. The editor opens for each photo',
        '│ in turn.',
        '│',
        '│ DONE WHEN: tests cover picking 1 and 3 photos. No ADR is needed.',
        '',
        ...end,
        'Enter to select · ↑/↓ to navigate · Esc to cancel',
      ].join('\n');

    it('finds the end of the question above its options', () => {
      const screen = cut('❯ 1. Yes, correct', '  2. No, needs changes', '  3. Type something.');

      expect(showsQuestion(screen, [summary])).toBe(true);
    });

    it('refuses the end of another question', () => {
      const other = single('Is this plan correct?\n\nNo ADR is needed.', 'Yes, correct');
      const screen = cut('❯ 1. Yes, correct', '  2. No, needs changes');

      expect(showsQuestion(screen, [other])).toBe(false);
    });

    it('refuses a screen without the options', () => {
      expect(showsQuestion(cut(), [summary])).toBe(false);
    });

    it('finds the options below a question with its own numbered lines', () => {
      const screen = [
        '│ DECISIONS',
        '│ 1. Pick several photos at once.',
        '│ 2. The editor opens for each photo in turn.',
        '│',
        '│ DONE WHEN: tests cover picking 1 and 3 photos. No ADR is needed.',
        '❯ 1. Yes, correct',
      ].join('\n');

      expect(showsQuestion(screen, [summary])).toBe(true);
    });

    it('refuses a short dialog below a blank screen top', () => {
      const proceed = single('Is the summary correct? Then proceed?', 'Yes');
      const screen = ['', '', 'proceed?', '❯ 1. Yes', '  2. No'].join('\n');

      expect(showsQuestion(screen, [proceed])).toBe(false);
    });

    it('refuses an end that another question of the call shares', () => {
      const first = single('Pick a colour. Which one?', 'Red');
      const second = single('Pick a size. Which one?', 'Small');
      const screen = ['│ Which one?', '❯ 1. Small'].join('\n');

      expect(showsQuestion(screen, [first, second])).toBe(false);
    });

    it('refuses the options alone', () => {
      const screen = ['❯ 1. Yes, correct', '  2. No, needs changes', 'Enter to select'].join('\n');

      expect(showsQuestion(screen, [summary])).toBe(false);
    });
  });
});

describe('answerExcerpt', () => {
  it('joins the labels of each question, and the questions', () => {
    expect(answerExcerpt([color, pets], [[2], [0, 2]])).toBe('Blue; Cat, Fish');
  });

  it('cuts a long answer to 80 characters', () => {
    const long = single('Why?', 'x'.repeat(100));

    expect(answerExcerpt([long], [[0]])).toBe(`${'x'.repeat(79)}…`);
  });
});
