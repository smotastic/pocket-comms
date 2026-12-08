import { type Context, div, type Element } from 'gpui-kit';
import { h_flex, Input, type InputState, Textarea, type TextareaState, v_flex } from 'gpui-base';
import {
  AGENT_CHOICES,
  type AgentChoice,
  type ModelOption,
  type NewTaskForm,
} from '../new-task-model.js';
import type { Notice } from '../notice.js';
import { NEON } from '../theme.js';
import { button, label, noticeLine } from './parts.js';

// The New task dialog (spec 065, requirements 3 to 9), in the planet dialog's look.

export interface TaskScreen {
  readonly planet: string;
  readonly form: NewTaskForm;
  readonly task: TextareaState;
  readonly branch: InputState;
  readonly models: ReadonlyArray<ModelOption>;
  readonly whatHappens: ReadonlyArray<string>;
  readonly canCreate: boolean;
  readonly creating: boolean;
  /** The failure above the fields, and each refused field's message. */
  readonly notice: Notice | undefined;
  readonly fields: Readonly<Record<string, string>>;
  readonly modelsFailed: boolean;
  /** After Create: the result lines, and the line of Go to it when it found no space. */
  readonly result: ReadonlyArray<string> | undefined;
  readonly goNotice: string | undefined;
  readonly chooseAgent: (agent: AgentChoice, cx: Context) => void;
  readonly chooseModel: (model: string, cx: Context) => void;
  readonly create: (cx: Context) => void;
  readonly goToIt: (cx: Context) => void;
  readonly close: (cx: Context) => void;
}

const muted = (text: string) =>
  div().text_size(11.5).text_color(NEON.muted).whitespace_normal().child(text);

const fieldError = (message: string | undefined): ReadonlyArray<Element> =>
  message === undefined
    ? []
    : [div().text_size(11.5).text_color(NEON.danger).whitespace_normal().child(message)];

/** A text field's frame: Herdr's inputs draw no edge of their own. */
const frame = (control: Element, error: string | undefined) =>
  div()
    .px(8)
    .py(6)
    .bg(NEON.surface)
    .border_1()
    .border_color(error === undefined ? NEON.border : NEON.danger)
    .child(control);

const field = (title: string, control: Element, error: string | undefined) =>
  v_flex().gap(4).child(label(title)).child(control).children(fieldError(error));

/** A row of choices, the chosen one lit, as the planet dialog's autonomy levels. */
const choices = <T extends string>(
  id: string,
  options: ReadonlyArray<{ readonly id: T; readonly label: string }>,
  chosen: T,
  choose: (id: T, cx: Context) => void,
) =>
  h_flex()
    .gap(6)
    .flex_wrap()
    .children(
      options.map((option, index) => {
        const on = option.id === chosen;
        return div()
          .id(`${id}-${index}`)
          .px(10)
          .py(4)
          .border_1()
          .border_color(on ? NEON.accent : NEON.border)
          .bg(on ? '#f0529c33' : NEON.night)
          .text_size(11.5)
          .font_bold()
          .text_color(on ? NEON.text : NEON.muted)
          .cursor_pointer()
          .on_click((_event, cx) => choose(option.id, cx))
          .child(option.label.toUpperCase());
      }),
    );

const formBody = (screen: TaskScreen): ReadonlyArray<Element> => [
  field('Task', frame(Textarea.new(screen.task), screen.fields['task']), screen.fields['task']),
  field(
    'Branch',
    frame(Input.new(screen.branch), screen.fields['branch']),
    screen.fields['branch'],
  ),
  field(
    'Agent',
    choices('agent', AGENT_CHOICES, screen.form.agent, screen.chooseAgent),
    screen.fields['agent'],
  ),
  ...(screen.form.agent === 'none'
    ? []
    : [
        field(
          'Model',
          v_flex()
            .gap(4)
            .child(choices('model', screen.models, screen.form.model, screen.chooseModel))
            .when(screen.modelsFailed, (el) =>
              el.child(muted('The models could not be read: the agent starts on its default.')),
            ),
          screen.fields['model'],
        ),
      ]),
  v_flex()
    .gap(4)
    .pt(10)
    .border_t_1()
    .border_color('#f0529c66')
    .child(label('What happens'))
    .children(screen.whatHappens.map(muted)),
  h_flex()
    .gap(8)
    .items_center()
    .child(
      screen.creating
        ? muted('Creating…')
        : screen.canCreate
          ? button('create', 'Create', 'primary', screen.create)
          : div()
              .h(26)
              .px(10)
              .rounded(3)
              .items_center()
              .bg(NEON.raised)
              .text_size(11.5)
              .font_bold()
              .text_color(NEON.dim)
              .child('Create'),
    )
    .child(muted('Type the task; the first line becomes the title.')),
];

const resultBody = (screen: TaskScreen, result: ReadonlyArray<string>): ReadonlyArray<Element> => [
  div().text_size(13).font_bold().text_color(NEON.success).child('Created.'),
  ...result.map((line) =>
    div().text_size(12.5).text_color(NEON.text).whitespace_normal().child(line),
  ),
  ...(screen.goNotice === undefined ? [] : [muted(screen.goNotice)]),
  h_flex()
    .gap(8)
    .child(button('go-to-it', 'Go to it', 'primary', screen.goToIt))
    .child(button('done', 'Close', 'quiet', screen.close)),
];

/** The New task dialog of one planet. */
export const taskDialog = (screen: TaskScreen): Element =>
  v_flex()
    .size_full()
    .bg(NEON.night)
    .border_1()
    .border_color(NEON.accent)
    .text_color(NEON.text)
    .child(
      h_flex()
        .px(14)
        .py(10)
        .gap(10)
        .items_center()
        .border_b_1()
        .border_color(NEON.border)
        .bg('#f0529c26')
        .child(div().text_size(16).font_weight(800).text_color(NEON.text).child('New task'))
        .child(div().text_size(12).font_bold().text_color(NEON.link).child(screen.planet))
        .child(div().flex_1())
        .child(button('close', 'Close', 'quiet', screen.close)),
    )
    .child(
      v_flex()
        .id('task-body')
        .flex_1()
        .min_h(0)
        .overflow_y_scrollbar()
        .p(14)
        .gap(12)
        .when(screen.notice !== undefined, (el) =>
          el.child(noticeLine(screen.notice ?? { kind: 'refused', text: '' })),
        )
        .children(
          screen.result === undefined ? formBody(screen) : resultBody(screen, screen.result),
        ),
    );
