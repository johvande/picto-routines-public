import { localeDefaultPaper } from '@picto/i18n';
import type { FormEvent } from 'react';
import { FormattedMessage } from 'react-intl';
import {
  PAPER_MM,
  TEMPLATES,
  type LayoutChoice,
  type LayoutOptions,
  type Orientation,
  type Paper,
  type PresetSize,
  type EditError,
  type Template,
} from './routines-api';
import { EDIT_ERROR_MESSAGES } from './StepList';

// Layout and paper picker (S-24): template, paper size, orientation, colour mode and options.
// Every choice is saved by the page as a `set-layout` edit, a new version (DM-03), and the
// preview follows. The paper the locale prints on (CLDR, I18N-05) is marked as the default and
// one button puts the routine back on it. Native radios, a select, checkboxes and number
// fields, so it all works with a keyboard (A11Y-01). While a change saves the picker is marked
// busy but still passes every choice on: arrow keys make a choice per press, and the page
// saves the last one once the running save is stored. A plain function without hooks, so
// tests can read its element tree.

export interface LayoutPickerProps {
  layout: LayoutChoice;
  /** The routine's locale: its default paper is marked. */
  locale: string;
  saving?: boolean;
  /** The last layout choice was not stored. */
  saveError?: EditError;
  onChange: (layout: LayoutChoice) => void;
}

const TEMPLATE_MESSAGES = {
  'vertical-strip': 'routines.layout.template.verticalStrip',
  'horizontal-row': 'routines.layout.template.horizontalRow',
  'cut-out-cards': 'routines.layout.template.cutOutCards',
  'now-next': 'routines.layout.template.nowNext',
} as const satisfies Record<Template, string>;

/** One line of advice under the chosen layout; the tips page (/guide) has the rest. */
const TEMPLATE_TIPS = {
  'vertical-strip': 'routines.layout.tip.verticalStrip',
  'horizontal-row': 'routines.layout.tip.horizontalRow',
  'cut-out-cards': 'routines.layout.tip.cutOutCards',
  'now-next': 'routines.layout.tip.nowNext',
} as const satisfies Record<Template, string>;

const SIZES = ['A4', 'Letter', 'A5'] as const satisfies readonly PresetSize[];
const SIZE_MESSAGES = {
  A4: 'routines.layout.paperSize.a4',
  Letter: 'routines.layout.paperSize.letter',
  A5: 'routines.layout.paperSize.a5',
} as const satisfies Record<PresetSize, string>;

/** Portrait sizes in mm (packages/renderer `paperSizeMm`). */
const PRESET_MM = {
  A4: { widthMm: 210, heightMm: 297 },
  Letter: { widthMm: 215.9, heightMm: 279.4 },
  A5: { widthMm: 148, heightMm: 210 },
} as const satisfies Record<PresetSize, { widthMm: number; heightMm: number }>;

/** Cards per page offered for cut-out cards; empty means as many as fit (the renderer's). */
const CARD_COUNTS = [1, 2, 3, 4, 6, 8, 9, 12, 16, 20, 24] as const;

/** Toggles and their schema defaults (routine.schema.json `layout.options`). */
const TOGGLES = [
  { key: 'cutLines', id: 'layout-cut-lines', message: 'routines.layout.cutLines', fallback: true },
  {
    key: 'showTimes',
    id: 'layout-show-times',
    message: 'routines.layout.showTimes',
    fallback: true,
  },
  {
    key: 'showLabels',
    id: 'layout-show-labels',
    message: 'routines.layout.showLabels',
    fallback: true,
  },
  { key: 'doneBox', id: 'layout-done-box', message: 'routines.layout.doneBox', fallback: false },
  {
    key: 'doneArea',
    id: 'layout-done-area',
    message: 'routines.layout.doneArea',
    fallback: false,
  },
  {
    key: 'howToPage',
    id: 'layout-how-to-page',
    message: 'routines.layout.howToPage',
    fallback: false,
  },
] as const;

/** Options a template does not print: now/next has no cut lines and no Klaar card. */
const NOT_ON_NOW_NEXT: ReadonlySet<string> = new Set(['cutLines', 'doneArea']);

/** The paper as it lies, in mm. */
function paperMm(paper: Paper): { widthMm: number; heightMm: number } {
  if (paper.size === 'custom') return { widthMm: paper.widthMm, heightMm: paper.heightMm };
  const { widthMm, heightMm } = PRESET_MM[paper.size];
  return paper.orientation === 'landscape'
    ? { widthMm: heightMm, heightMm: widthMm }
    : { widthMm, heightMm };
}

function orientationOf(paper: Paper): Orientation {
  if (paper.size !== 'custom') return paper.orientation;
  if (paper.orientation) return paper.orientation;
  return paper.widthMm > paper.heightMm ? 'landscape' : 'portrait';
}

const isSide = (v: number) => Number.isFinite(v) && v >= PAPER_MM.min && v <= PAPER_MM.max;

/** The value of a named form control, read without FormData so tests need no DOM. */
const fieldValue = (form: HTMLFormElement, name: string): string => {
  const item = form.elements.namedItem(name) as { value?: unknown } | null;
  return typeof item?.value === 'string' ? item.value : '';
};

const samePaper = (a: Paper, b: Paper) => JSON.stringify(a) === JSON.stringify(b);

export function LayoutPicker({
  layout,
  locale,
  saving = false,
  saveError,
  onChange,
}: LayoutPickerProps) {
  const { template, paper, options } = layout;
  const localeDefault = localeDefaultPaper(locale);
  const send = onChange;
  const setOptions = (next: LayoutOptions) => send({ ...layout, options: next });
  const withoutCards = (): LayoutOptions => {
    const rest = { ...options };
    delete rest.cardsPerPage;
    return rest;
  };

  const chooseTemplate = (next: Template) => {
    // Cards per page belongs to the cut-out cards only.
    send({ template: next, paper, options: next === 'cut-out-cards' ? options : withoutCards() });
  };

  const chooseSize = (value: string) => {
    if (value === 'custom') {
      if (paper.size !== 'custom')
        send({ ...layout, paper: { size: 'custom', ...paperMm(paper) } });
      return;
    }
    const size = SIZES.find((s) => s === value);
    if (size) send({ ...layout, paper: { size, orientation: orientationOf(paper) } });
  };

  const submitSize = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const widthMm = Number(fieldValue(event.currentTarget, 'width'));
    const heightMm = Number(fieldValue(event.currentTarget, 'height'));
    // An empty field gives 0, so it never passes.
    if (!isSide(widthMm) || !isSide(heightMm)) return;
    if (paper.size === 'custom' && paper.widthMm === widthMm && paper.heightMm === heightMm) return;
    send({ ...layout, paper: { size: 'custom', widthMm, heightMm } });
  };

  const chooseCards = (value: string) => {
    const rest = withoutCards();
    const count = Number(value);
    setOptions(value !== '' && Number.isInteger(count) ? { ...rest, cardsPerPage: count } : rest);
  };

  const radio = (
    group: string,
    value: string,
    checked: boolean,
    onPick: () => void,
    label: React.ReactNode,
  ) => {
    const id = `layout-${group}-${value}`;
    return (
      <span className="layout-choice" key={value}>
        <input
          type="radio"
          id={id}
          name={`layout-${group}`}
          value={value}
          checked={checked}
          onChange={onPick}
        />
        <label htmlFor={id}>{label}</label>
      </span>
    );
  };

  const colourMode = options.colourMode ?? 'colour';
  // A stored count the list does not offer stays in it, so the select shows what is stored.
  const storedCards = options.cardsPerPage;
  const cardCounts: readonly number[] =
    storedCards === undefined || CARD_COUNTS.some((n) => n === storedCards)
      ? CARD_COUNTS
      : [...CARD_COUNTS, storedCards].sort((a, b) => a - b);
  const custom = paper.size === 'custom' ? paper : undefined;
  const preset = paper.size === 'custom' ? undefined : paper.size;
  // An <option> takes plain text only, so its messages are rendered through a function.
  const sizeOption = (size: PresetSize) => (
    <FormattedMessage key={size} id={SIZE_MESSAGES[size]}>
      {(name) =>
        size === localeDefault.size ? (
          <FormattedMessage id="routines.layout.paperDefault" values={{ size: name.join('') }}>
            {(text) => <option value={size}>{text.join('')}</option>}
          </FormattedMessage>
        ) : (
          <option value={size}>{name.join('')}</option>
        )
      }
    </FormattedMessage>
  );

  return (
    <section className="layout-picker" aria-labelledby="layout-title" aria-busy={saving}>
      <h2 id="layout-title">
        <FormattedMessage id="routines.layout.title" />
      </h2>
      {saveError ? (
        <p role="alert">
          <FormattedMessage id={EDIT_ERROR_MESSAGES[saveError]} />
        </p>
      ) : null}

      <fieldset>
        <legend>
          <FormattedMessage id="routines.layout.templates" />
        </legend>
        {TEMPLATES.map((t) =>
          radio(
            'template',
            t,
            t === template,
            () => chooseTemplate(t),
            <FormattedMessage id={TEMPLATE_MESSAGES[t]} />,
          ),
        )}
        <p className="layout-tip">
          <FormattedMessage id={TEMPLATE_TIPS[template]} />
        </p>
      </fieldset>

      <fieldset>
        <legend id="layout-paper-legend">
          <FormattedMessage id="routines.layout.paper" />
        </legend>
        <p>
          <select
            id="layout-paper"
            aria-labelledby="layout-paper-legend"
            value={paper.size}
            onChange={(event) => chooseSize(event.currentTarget.value)}
          >
            {SIZES.map(sizeOption)}
            <FormattedMessage id="routines.layout.paperSize.custom">
              {(text) => <option value="custom">{text.join('')}</option>}
            </FormattedMessage>
          </select>
        </p>
        {custom ? (
          // Typed sizes are saved together with the button, not on every key.
          <form
            className="layout-custom"
            onSubmit={submitSize}
            key={`${custom.widthMm}x${custom.heightMm}`}
          >
            <p id="layout-custom-hint">
              <FormattedMessage id="routines.layout.customHint" />
            </p>
            {(['width', 'height'] as const).map((side) => (
              <p key={side}>
                <label htmlFor={`layout-${side}`}>
                  <FormattedMessage id={`routines.layout.${side}`} />
                </label>
                <input
                  type="number"
                  id={`layout-${side}`}
                  name={side}
                  min={PAPER_MM.min}
                  max={PAPER_MM.max}
                  step={0.1}
                  required
                  defaultValue={side === 'width' ? custom.widthMm : custom.heightMm}
                  aria-describedby="layout-custom-hint"
                />
              </p>
            ))}
            <button type="submit">
              <FormattedMessage id="routines.layout.applySize" />
            </button>
          </form>
        ) : (
          <fieldset>
            <legend>
              <FormattedMessage id="routines.layout.orientation" />
            </legend>
            {(['portrait', 'landscape'] as const).map((o) =>
              radio(
                'orientation',
                o,
                paper.orientation === o,
                () => send({ ...layout, paper: { size: preset ?? 'A4', orientation: o } }),
                <FormattedMessage id={`routines.layout.${o}`} />,
              ),
            )}
          </fieldset>
        )}
        {samePaper(paper, localeDefault) ? null : (
          <p>
            <button type="button" onClick={() => send({ ...layout, paper: localeDefault })}>
              <FormattedMessage
                id="routines.layout.useDefault"
                values={{ size: <FormattedMessage id={SIZE_MESSAGES[localeDefault.size]} /> }}
              />
            </button>
          </p>
        )}
      </fieldset>

      <fieldset>
        <legend>
          <FormattedMessage id="routines.layout.colourMode" />
        </legend>
        {(['colour', 'bw'] as const).map((mode) =>
          radio(
            'colour',
            mode,
            colourMode === mode,
            () => setOptions({ ...options, colourMode: mode }),
            <FormattedMessage id={`routines.layout.${mode}`} />,
          ),
        )}
      </fieldset>

      <fieldset>
        <legend>
          <FormattedMessage id="routines.layout.options" />
        </legend>
        {TOGGLES.filter((t) => !(template === 'now-next' && NOT_ON_NOW_NEXT.has(t.key))).map(
          (t) => {
            const checked = options[t.key] ?? t.fallback;
            return (
              <span className="layout-choice" key={t.key}>
                <input
                  type="checkbox"
                  id={t.id}
                  checked={checked}
                  onChange={() => setOptions({ ...options, [t.key]: !checked })}
                />
                <label htmlFor={t.id}>
                  <FormattedMessage id={t.message} />
                </label>
              </span>
            );
          },
        )}
        {template === 'cut-out-cards' ? (
          <p>
            <label htmlFor="layout-cards">
              <FormattedMessage id="routines.layout.cardsPerPage" />
            </label>
            <select
              id="layout-cards"
              value={options.cardsPerPage === undefined ? '' : String(options.cardsPerPage)}
              onChange={(event) => chooseCards(event.currentTarget.value)}
            >
              <FormattedMessage id="routines.layout.cardsAuto">
                {(text) => <option value="">{text.join('')}</option>}
              </FormattedMessage>
              {cardCounts.map((n) => (
                <option key={n} value={String(n)}>
                  {n}
                </option>
              ))}
            </select>
          </p>
        ) : null}
      </fieldset>
    </section>
  );
}
