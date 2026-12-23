import { describe, expect, it } from '@effect/vitest';
import * as Result from 'effect/Result';
import {
  answerExcerpt,
  answerSteps,
  chatKeys,
  dialogLook,
  showsDialogRows,
  showsQuestion,
} from './answer.js';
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

describe('answerSteps', () => {
  const pressing = (...keys: ReadonlyArray<string>) => Result.succeed([{ keys }]);

  // Each sequence answered the call as intended in Claude Code v2.1.323.
  it('chooses the only single choice with its digit, which submits', () => {
    expect(answerSteps([single('Pick a color?', 'Red', 'Green', 'Blue')], [[1]])).toEqual(
      pressing('2'),
    );
  });

  it('toggles a lone multiple choice, moves on to the review and submits', () => {
    expect(answerSteps([pets], [[0, 2]])).toEqual(pressing('1', '3', 'right', '1'));
  });

  it('answers two single choices, then submits the review', () => {
    expect(answerSteps([color, size], [[3], [1]])).toEqual(pressing('4', '2', '1'));
  });

  it('answers a single and a multiple choice, then submits the review', () => {
    expect(answerSteps([color, pets], [[2], [0, 2]])).toEqual(
      pressing('3', '1', '3', 'right', '1'),
    );
  });

  it('moves to a single choice with previews and chooses it with Enter, which submits', () => {
    expect(answerSteps([withPreviews], [[1]])).toEqual(pressing('2', 'enter'));
  });

  it('answers a single choice with previews and a multiple choice, then submits the review', () => {
    expect(answerSteps([withPreviews, pets], [[1], [0, 2]])).toEqual(
      pressing('2', 'enter', '1', '3', 'right', '1'),
    );
  });

  it('refuses answers for a different number of questions', () => {
    expect(answerSteps([color, size], [[0]])).toEqual(invalid('Answer each of the 2 questions.'));
  });

  it('refuses no answers for a single question in the singular', () => {
    expect(answerSteps([color], [])).toEqual(invalid('Answer the question.'));
  });

  it('refuses a question without a chosen option', () => {
    expect(answerSteps([color, pets], [[0], []])).toEqual(
      invalid('Choose an option for "Which pets?".'),
    );
  });

  it('refuses two options for a single choice', () => {
    expect(answerSteps([color], [[0, 1]])).toEqual(
      invalid('Choose only one option for "Pick a color?".'),
    );
  });

  it.each([[[3]], [[-1]], [[0.5]]])('refuses the option %j that the question lacks', (chosen) => {
    expect(answerSteps([pets], [chosen])).toEqual(invalid('"Which pets?" has no such option.'));
  });

  it('refuses the same option twice', () => {
    expect(answerSteps([pets], [[1, 1]])).toEqual(
      invalid('Choose each option of "Which pets?" once.'),
    );
  });

  it('refuses a question whose options are unknown', () => {
    expect(answerSteps([{ text: 'Keep Nx?' }], [[0]])).toEqual(
      invalid('"Keep Nx?" offers no options to choose.'),
    );
  });

  describe('with own answers', () => {
    const three = single('Pick a colour?', 'Red', 'Green', 'Blue');
    const sizes = multiple('Pick sizes?', 'Small', 'Large');

    // Each sequence answered the call as intended in Claude Code v2.1.323 (spec 049).
    it('moves to Type something, types the answer and chooses it with Enter, which submits', () => {
      expect(answerSteps([three], [[]], ['Purple'])).toEqual(
        Result.succeed([{ keys: ['4'] }, { text: 'Purple' }, { keys: ['enter'] }]),
      );
    });

    it('types into a multiple choice after its options, leaves with Tab and moves on with Enter', () => {
      expect(answerSteps([three, sizes], [[0], [1]], ['', 'Medium'])).toEqual(
        Result.succeed([
          { keys: ['1', '2', 'down', 'down'] },
          { text: 'Medium' },
          { keys: ['tab', 'enter', '1'] },
        ]),
      );
    });

    it('answers a single choice in its own words before a multiple choice', () => {
      expect(answerSteps([three, sizes], [[], [0]], ['Purple', ''])).toEqual(
        Result.succeed([
          { keys: ['4'] },
          { text: 'Purple' },
          { keys: ['enter', '1', 'right', '1'] },
        ]),
      );
    });

    it('takes a multiple choice with an own answer alone', () => {
      expect(answerSteps([sizes], [[]], ['Medium'])).toEqual(
        Result.succeed([
          { keys: ['down', 'down'] },
          { text: 'Medium' },
          { keys: ['tab', 'enter', '1'] },
        ]),
      );
    });

    it('reaches Type something after a fourth option with the digit 5', () => {
      expect(answerSteps([color], [[]], ['Purple'])).toEqual(
        Result.succeed([{ keys: ['5'] }, { text: 'Purple' }, { keys: ['enter'] }]),
      );
    });

    it('sends an own answer as typed text: one line, trimmed', () => {
      expect(answerSteps([three], [[]], ['  Light\nblue '])).toEqual(
        Result.succeed([{ keys: ['4'] }, { text: 'Light blue' }, { keys: ['enter'] }]),
      );
    });

    it('takes blank own answers as none', () => {
      expect(answerSteps([three], [[1]], ['  '])).toEqual(pressing('2'));
    });

    it('refuses an option and an own answer for a single choice', () => {
      expect(answerSteps([three], [[0]], ['Purple'])).toEqual(
        invalid('Choose an option or write your own answer for "Pick a colour?", not both.'),
      );
    });

    it('refuses an own answer for a question with previews', () => {
      expect(answerSteps([withPreviews], [[]], ['Purple'])).toEqual(
        invalid('"Pick a color?" takes no own answer.'),
      );
    });

    it('refuses an own answer of control characters alone', () => {
      expect(answerSteps([three], [[]], ['\u0001\u0002'])).toEqual(
        invalid('Write your own answer for "Pick a colour?" in words.'),
      );
    });

    it('refuses own answers for a different number of questions', () => {
      expect(answerSteps([three, sizes], [[0], [1]], ['Purple'])).toEqual(
        invalid('Give one own answer per question, empty for none.'),
      );
    });

    it('refuses an own answer longer than typed text may be', () => {
      expect(answerSteps([three], [[]], ['x'.repeat(2_001)])).toEqual(
        invalid('The own answer for "Pick a colour?" is longer than 2000 characters.'),
      );
    });
  });

  it('refuses an option that has no digit in the dialog', () => {
    const many = single('Pick one?', 'A', 'B', 'C', 'D', 'E');
    expect(answerSteps([many], [[4]])).toEqual(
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

describe('chatKeys', () => {
  it('chooses Chat about this by its digit after the options of the first question', () => {
    expect(chatKeys([single('Pick a colour?', 'Red', 'Green', 'Blue'), pets])).toEqual(
      Result.succeed(['5']),
    );
  });

  // Probed: on a multiple choice's tab, Chat about this's digit ends the call as on a single choice.
  it('chooses Chat about this by its digit below a multiple choice', () => {
    expect(chatKeys([multiple('Pick sizes?', 'Small', 'Large')])).toEqual(Result.succeed(['4']));
  });

  it('reaches Chat about this after a fourth option with the digit 6', () => {
    expect(chatKeys([color])).toEqual(Result.succeed(['6']));
  });

  it('moves down to Chat about this below options with previews and chooses it with Enter', () => {
    expect(chatKeys([withPreviews])).toEqual(Result.succeed(['down', 'down', 'down', 'enter']));
  });

  it('refuses a first question whose options are unknown', () => {
    expect(chatKeys([{ text: 'Keep Nx?' }])).toEqual(
      invalid('"Keep Nx?" offers no options to choose.'),
    );
  });
});

describe('showsDialogRows', () => {
  // As Claude Code v2.1.323 draws them (spec 049).
  const three = single('Pick a colour?', 'Red', 'Green', 'Blue');
  const singleDialog = [
    ' ☐ Colour',
    '',
    'Pick a colour?',
    '',
    '❯ 1. Red',
    '     Choose red.',
    '  2. Green',
    '  3. Blue',
    '  4. Type something.',
    '────────────────────────',
    '  5. Chat about this',
    '',
    'Enter to select · ↑/↓ to navigate · Esc to cancel',
  ];

  it('finds Type something and Chat about this after the options of a single choice', () => {
    expect(showsDialogRows(singleDialog.join('\n'), [three])).toBe(true);
  });

  it('reads through the colours of the screen', () => {
    const coloured = singleDialog.map((line) => `\u001b[2m${line}\u001b[0m`).join('\n');

    expect(showsDialogRows(coloured, [three])).toBe(true);
  });

  it('finds the rows of a multiple choice', () => {
    const sizes = multiple('Pick sizes?', 'Small', 'Large');
    const screen = [
      '←  ☐ Size  ☐ Colour  ✔ Submit  →',
      'Pick sizes?',
      '❯ 1. [ ] Small',
      '  2. [ ] Large',
      '  3. [ ] Type something',
      '     Submit',
      '────────────────────────',
      '  4. Chat about this',
    ].join('\n');

    expect(showsDialogRows(screen, [sizes])).toBe(true);
  });

  it('finds Chat about this without a digit below options with previews', () => {
    const screen = [
      ' ☐ Color',
      'Pick a color?',
      '❯ 1. Red                  ┌──────────┐',
      '  2. Green                │ red      │',
      '  3. Blue                 └──────────┘',
      '                          Notes: press n to add notes',
      '────────────────────────',
      '  Chat about this',
    ].join('\n');

    expect(showsDialogRows(screen, [withPreviews])).toBe(true);
  });

  it('refuses rows at other digits than the question puts them', () => {
    expect(showsDialogRows(singleDialog.join('\n'), [color])).toBe(false);
  });

  it('refuses a dialog without Chat about this', () => {
    const screen = singleDialog.filter((line) => !line.includes('Chat about this')).join('\n');

    expect(showsDialogRows(screen, [three])).toBe(false);
  });

  it('refuses a dialog without Type something', () => {
    const screen = singleDialog.filter((line) => !line.includes('Type something')).join('\n');

    expect(showsDialogRows(screen, [three])).toBe(false);
  });

  it('refuses a numbered Chat about this for a question with previews', () => {
    expect(showsDialogRows(singleDialog.join('\n'), [withPreviews])).toBe(false);
  });
});

// As Claude Code v2.1.355 draws and answers them.
describe('the Ask dialog', () => {
  const three = single('Pick a colour?', 'Red', 'Green', 'Blue');
  const sizes = multiple('Pick sizes?', 'Small', 'Large');
  const rule = '────────────────────────';
  const footer = '  ↑/↓ to navigate · enter to select · esc to cancel';
  const colourRows = [
    '  ❯ 1. Red',
    '       Choose red.',
    '    2. Green',
    '    3. Blue',
    '    4. Type something else',
  ];
  const sizeRows = [
    '  ❯ 1. [ ] Small',
    '           Choose small.',
    '    2. [ ] Large',
    '    3. [ ] Type something else',
    '       Submit',
  ];
  const drawn = (...lines: ReadonlyArray<string>) => [rule, ...lines, '', footer].join('\n');
  const colourDialog = drawn('  Ask · Colour', '', '  Pick a colour?', ...colourRows);
  const sizeDialog = drawn('  Ask · Size', '', '  Pick sizes?', ...sizeRows);
  const bothDialog = drawn('  Ask  Colour   Size   Submit', '  Pick a colour?', ...colourRows);

  it.each<[string, string, ReadonlyArray<Question>]>([
    ['a lone single choice', colourDialog, [three]],
    ['a lone multiple choice', sizeDialog, [sizes]],
    ['the first of two questions', bothDialog, [three, sizes]],
  ])('finds %s with its rows', (_, screen, questions) => {
    expect(showsQuestion(screen, questions)).toBe(true);
    expect(dialogLook(screen, questions)).toBe('ask');
    expect(showsDialogRows(screen, questions)).toBe(true);
  });

  it('reads through the colours of the screen', () => {
    const screen = drawn(
      '  \u001b[1mAsk\u001b[0m\u001b[2m · \u001b[0mColour',
      '  Pick a colour?',
      ...colourRows,
    );

    expect(showsQuestion(screen, [three])).toBe(true);
    expect(dialogLook(screen, [three])).toBe('ask');
  });

  it('finds a question behind its bar', () => {
    const question = single('Can you push the tag?\n\n! git push origin v1', 'Yes', 'No');
    const screen = drawn(
      '  Ask · Release tag',
      '',
      '  │ Can you push the',
      '  │ tag?',
      '  │',
      '  │ ! git push origin v1',
      '  ❯ 1. Yes',
      '    2. No',
      '    3. Type something else',
    );

    expect(showsQuestion(screen, [question])).toBe(true);
  });

  it('finds a question taller than the screen by its end and its rows', () => {
    const question = single('Is this right?\n\n1. One photo.\n\nDONE WHEN: tests.', 'Yes', 'No');
    const screen = [
      '  │ 1. One photo.',
      '  │',
      '  │ DONE WHEN: tests.',
      '  ❯ 1. Yes',
      '    2. No',
      '    3. Type something else',
      ' ↑ 21 more lines',
      footer,
    ].join('\n');

    expect(showsQuestion(screen, [question])).toBe(true);
    expect(dialogLook(screen, [question])).toBe('ask');
  });

  it('refuses a dialog with an answered tab', () => {
    const screen = drawn('  Ask  Colour ✔   Size   Submit', '  Pick a colour?', ...colourRows);

    expect(showsQuestion(screen, [three, sizes])).toBe(false);
  });

  it('refuses a lone multiple choice with a checked option, which has no tab to show it', () => {
    expect(showsQuestion(sizeDialog.replace('1. [ ]', '1. [✔]'), [sizes])).toBe(false);
  });

  it('takes a checked line of the question itself as its text', () => {
    const question = single('Progress:\n1. [✔] Build\nGo on?', 'Yes');
    const screen = drawn(
      '  Ask · Progress',
      '  Progress:',
      '  1. [✔] Build',
      '  Go on?',
      '  ❯ 1. Yes',
      '    2. Type something else',
    );

    expect(showsQuestion(screen, [question])).toBe(true);
  });

  it('knows a lone multiple choice whose heading is off the screen by its own-answer row', () => {
    const screen = ['  Pick sizes?', ...sizeRows, ' ↑ 21 more lines', footer].join('\n');

    expect(dialogLook(screen, [sizes])).toBe('ask');
  });

  it('refuses the review of the answers', () => {
    const screen = drawn(
      '  Ask  Colour ✔   Size ✔   Submit',
      '  Colour:  Green',
      '  Size:    Small',
      '  ❯ 1. Submit answers',
      '    2. Cancel',
    );

    expect(showsQuestion(screen, [three, sizes])).toBe(false);
  });

  it('refuses rows at other digits than the question puts them', () => {
    expect(showsDialogRows(colourDialog, [color])).toBe(false);
  });

  it('tells the dialog with Chat about this apart', () => {
    const screen = [' ☐ Colour', 'Pick a colour?', '❯ 1. Red', '  4. Type something.'].join('\n');

    expect(dialogLook(screen, [three])).toBe('chat');
  });

  it('submits a lone multiple choice with Enter on Submit, without a review', () => {
    expect(answerSteps([sizes], [[0, 1]], [], 'ask')).toEqual(
      Result.succeed([{ keys: ['1', '2', 'right', 'enter'] }]),
    );
  });

  it('submits a lone multiple choice with an own answer without a review', () => {
    expect(answerSteps([sizes], [[1]], ['Medium'], 'ask')).toEqual(
      Result.succeed([
        { keys: ['2', 'down', 'down'] },
        { text: 'Medium' },
        { keys: ['tab', 'enter'] },
      ]),
    );
  });

  it('types an own answer to a lone single choice', () => {
    expect(answerSteps([three], [[]], ['Purple'], 'ask')).toEqual(
      Result.succeed([{ keys: ['4'] }, { text: 'Purple' }, { keys: ['enter'] }]),
    );
  });

  it('submits the review of several questions', () => {
    expect(answerSteps([three, sizes], [[1], [0]], [], 'ask')).toEqual(
      Result.succeed([{ keys: ['2', '1', 'right', '1'] }]),
    );
  });

  it('ends the questions with Escape, as it has no Chat about this', () => {
    expect(chatKeys([three, sizes], 'ask')).toEqual(Result.succeed(['esc']));
  });
});

describe('answerExcerpt', () => {
  it('adds the own answers after the chosen labels, as Claude records them', () => {
    expect(answerExcerpt([color, pets], [[], [1]], ['Purple', 'Hamster'])).toBe(
      'Purple; Dog, Hamster',
    );
  });

  it('records an own answer as it is typed, on one line', () => {
    expect(answerExcerpt([color], [[]], [' Light\tblue '])).toBe('Light blue');
  });

  it('joins the labels of each question, and the questions', () => {
    expect(answerExcerpt([color, pets], [[2], [0, 2]])).toBe('Blue; Cat, Fish');
  });

  it('cuts a long answer to 80 characters', () => {
    const long = single('Why?', 'x'.repeat(100));

    expect(answerExcerpt([long], [[0]])).toBe(`${'x'.repeat(79)}…`);
  });
});
