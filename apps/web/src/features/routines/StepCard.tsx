import { ChevronDown } from 'lucide-react';
import type { FocusEvent, FormEvent, KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { FormattedMessage } from 'react-intl';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/cn';
import { hasEmoji } from '@/lib/printable';
import { formatStepTime, type FocusControl, type FocusTarget } from './editor-state';
import { Picto, PictoName, symbolName } from './Picto';
import { PictoChoices } from './PictoChoices';
import type { StepActions } from './StepList';
import { symbolKey, type Draft, type DraftStep, type StepEdit } from './routines-api';

// One step as a card (design 6.2). Closed, the card is one button (picto, label, time) that
// opens it in place; the drag handle sits beside that button, never inside it. Open, the same
// button stays as the header of a disclosure (aria-expanded, aria-controls) and keeps focus;
// the panel below it holds the step's tools: the current picto, the other pictos (slot), "Meer…"
// (the symbol picker), the label and time fields, Up and Down, Remove, and "Meer opties" (own
// photo, done box, location copy). The name and the time save by themselves when the parent
// leaves the field (Enter does the same and puts focus on the card's button), so there is no
// "Bewaren" per field (review 30 Nov 2026). A name with an emoji is not saved and a hint says
// why: the cards cannot print it. "Sluiten", Escape anywhere in the card, or opening another
// card closes it; Escape drops text that was not saved yet. While an edit
// saves, the edit controls stay focusable but do nothing (aria-disabled); opening and closing
// still work. An unsure step (unresolved, with its 3 candidates) is a soft amber card that asks
// which picto fits, closed and open; one tap swaps it in, and it is a normal card again. Labels
// sit in <bdi>; images are decoration (alt="") next to a text name. A plain function without
// hooks, so tests can read its element tree.

/** routine.schema.json `$defs.label.maxLength`. */
const MAX_LABEL_LENGTH = 80;

/**
 * Ref callback for the target of a saved edit: moves focus there unless the parent has moved
 * on while it saved. Focus is taken only from the page body (the focused control went away,
 * or a dialog closed) or from inside the steps. Stable, so React calls it only on attach.
 */
export const focusInSteps = (element: HTMLElement | null) => {
  if (!element) return;
  const active = element.ownerDocument.activeElement;
  const steps = element.closest('.routine-steps') ?? element;
  if (!active || active === element.ownerDocument.body || steps.contains(active)) {
    element.focus();
  }
};

/** The value of a named form control, read without FormData so tests need no DOM. */
const fieldValue = (form: HTMLFormElement, name: string): string => {
  const item = form.elements.namedItem(name) as { value?: unknown } | null;
  return typeof item?.value === 'string' ? item.value : '';
};

export interface StepCardProps {
  draft: Draft;
  step: DraftStep;
  index: number;
  /** The index of the last step. */
  last: number;
  open: boolean;
  /** An edit is being saved: the edit controls do nothing until it settles. */
  saving: boolean;
  /** Where focus goes once after the last edit. */
  focus?: FocusTarget;
  actions: StepActions;
  /** The other pictos for this step, shown in the open card (not on an unsure card). */
  alternatives?: ReactNode;
  /** The drag handle (DragHandle), beside the card's button. */
  handle?: ReactNode;
}

/**
 * The marks a drag sets on the cards (`data-drag`, see DragHandle): the dragged card is lifted,
 * and a line in the gap shows where it will land, before or after the card it is over. The lift
 * eases in, except when the system asks for reduced motion.
 */
const DRAG_MARKS = [
  'transition-shadow duration-150 motion-reduce:transition-none',
  'data-[drag=lifted]:shadow-lg data-[drag=lifted]:outline-2 data-[drag=lifted]:outline-accent',
  "before:pointer-events-none before:absolute before:inset-x-0 before:hidden before:h-1 before:rounded-full before:bg-accent before:content-['']",
  'data-[drag=before]:before:-top-2 data-[drag=before]:before:block',
  'data-[drag=after]:before:-bottom-2 data-[drag=after]:before:block',
].join(' ');

const CHECK =
  'm-0 flex min-h-12 cursor-pointer flex-row items-center gap-3 font-sans text-ink [&>input]:size-6 [&>input]:shrink-0';

export function StepCard(props: StepCardProps) {
  const { draft, step, index, last, open, saving, focus, actions } = props;
  const nameId = `step-${step.id}-name`;
  const panelId = `step-${step.id}-panel`;
  const timeId = `step-${step.id}-time-text`;
  const currentId = `step-${step.id}-current`;
  const pictoId = `step-${step.id}-picto`;
  const flaggedId = `step-${step.id}-flagged`;
  const moreId = `step-${step.id}-more`;
  const labelCaptionId = `step-${step.id}-label-caption`;
  const timeCaptionId = `step-${step.id}-time-caption`;
  const labelHintId = `step-${step.id}-label-hint`;
  const unsure = step.symbol.kind === 'unresolved' && step.candidates.length > 0;
  const focusRef = (control: FocusControl) =>
    focus?.stepId === step.id && focus.control === control ? focusInSteps : undefined;
  /** Runs `work` unless an edit is being saved. */
  const when = (work: () => void) => () => {
    if (!saving) work();
  };
  const edit = (e: StepEdit) => when(() => actions.onEdit(e));

  const rename = (value: string) => {
    const label = value.normalize('NFC').trim();
    if (label === '' || label === step.label || hasEmoji(label)) return;
    when(() => actions.onEdit({ op: 'rename', stepId: step.id, label }))();
  };
  const setTime = (time: string) => {
    if (time === '' || time === step.time) return;
    when(() => actions.onEdit({ op: 'set-time', stepId: step.id, time }))();
  };
  /**
   * Enter in a field: focus goes to the card's button, like after an edit, and leaving the field
   * saves it (saveOnLeave). Without a DOM (tests) it saves here.
   */
  const submitField =
    (save: (value: string) => void, name: string) => (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      // A name with emoji is not saved: focus stays in the field, next to its hint.
      if (name === 'label' && hasEmoji(fieldValue(event.currentTarget, name))) return;
      const header = event.currentTarget
        .closest?.('li')
        ?.querySelector<HTMLElement>('[data-slot="card-button"]');
      if (header) header.focus();
      else save(fieldValue(event.currentTarget, name));
    };
  /** Enter in the time field: Chromium does not submit a form from a time input by itself. */
  const enterSubmits = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  };
  /** Leaving a field saves it, unless Escape is closing the card (it marks the fields). */
  const saveOnLeave = (save: (value: string) => void) => (event: FocusEvent<HTMLInputElement>) => {
    if (event.currentTarget.dataset['discard'] === 'true') return;
    save(event.currentTarget.value);
  };
  /** Shows the emoji hint while the name holds an emoji (set on the DOM: no hooks here). */
  const checkEmoji = (event: FormEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const bad = hasEmoji(input.value);
    const hint = input.form?.querySelector<HTMLElement>(`#${labelHintId}`);
    if (hint) hint.hidden = !bad;
    if (bad) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', labelHintId);
    } else {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
  };
  /**
   * Closes the card with focus on its button. The focus moves here, not through `focus`: after
   * an edit the target is already this button, so closeCard sets an equal target and the stable
   * ref callback is not called again, while the focused control unmounts with the panel.
   */
  const close = (from?: Element | null) => {
    from?.closest('li')?.querySelector<HTMLElement>('[data-slot="card-button"]')?.focus();
    actions.onCloseCard();
  };
  const escapeCloses = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    // Escape drops what was not saved: focus leaves the field, but that must not save it.
    const card = event.currentTarget as HTMLElement | undefined;
    for (const input of card?.querySelectorAll?.('input') ?? []) {
      input.dataset['discard'] = 'true';
    }
    close(event.currentTarget);
  };

  const candidates = unsure ? (
    <div className="px-3 pb-3">
      <PictoChoices
        tone="unsure"
        legend={<FormattedMessage id="cards.unsure" values={{ label: <bdi>{step.label}</bdi> }} />}
        choices={step.candidates.map((candidate) => ({
          key: symbolKey(candidate.symbol),
          name: symbolName(draft, candidate.symbol),
          imageUrl: draft.symbols[symbolKey(candidate.symbol)]?.imageUrl ?? null,
        }))}
        saving={saving}
        onChoose={(key) => {
          const candidate = step.candidates.find((c) => symbolKey(c.symbol) === key);
          if (!candidate) return;
          edit({
            op: 'swap',
            stepId: step.id,
            conceptId: candidate.conceptId,
            symbol: candidate.symbol,
          })();
        }}
      />
    </div>
  ) : null;

  const panel = (
    <div
      id={panelId}
      className="grid gap-4 rounded-b-xl border-t border-line bg-surface px-3 pt-4 pb-3 opacity-100 transition-opacity duration-150 starting:opacity-0 motion-reduce:transition-none"
    >
      <figure className="m-0 flex items-center gap-3" aria-labelledby={currentId}>
        <Picto draft={draft} step={step} className="size-20 ring-2 ring-accent ring-offset-2" />
        <figcaption className="grid">
          <span id={currentId} className="text-sm text-muted">
            <FormattedMessage id="cards.current" />
          </span>
          <span className="text-ink">
            <PictoName draft={draft} step={step} />
          </span>
        </figcaption>
      </figure>
      {unsure ? null : props.alternatives}
      <div>
        <Button
          type="button"
          variant="secondary"
          aria-disabled={saving}
          aria-describedby={moreId}
          ref={focusRef('change-picture')}
          onClick={when(() => actions.onOpenPicker({ kind: 'swap', stepId: step.id }))}
        >
          <FormattedMessage id="cards.more" />
        </Button>
        <span id={moreId} hidden>
          <FormattedMessage
            id="cards.moreDescription"
            values={{ label: <bdi>{step.label}</bdi> }}
          />
        </span>
      </div>
      <form
        key={`label-${step.label}`}
        className="m-0 grid gap-2"
        onSubmit={submitField(rename, 'label')}
      >
        <Label id={labelCaptionId} htmlFor={`step-${step.id}-label`}>
          <FormattedMessage id="routines.steps.labelField" />
        </Label>
        <Input
          id={`step-${step.id}-label`}
          name="label"
          defaultValue={step.label}
          maxLength={MAX_LABEL_LENGTH}
          required
          enterKeyHint="done"
          onInput={checkEmoji}
          onBlur={saveOnLeave(rename)}
        />
        <p id={labelHintId} hidden role="status" className="m-0 text-sm text-danger">
          <FormattedMessage id="routines.steps.noEmoji" />
        </p>
        {/* Enter submits a form without a submit button only when it has one field. */}
      </form>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          aria-disabled={saving || index === 0}
          ref={focusRef('move-up')}
          onClick={
            index === 0 ? () => {} : edit({ op: 'move', stepId: step.id, toIndex: index - 1 })
          }
        >
          <FormattedMessage id="routines.steps.moveUp" />
        </Button>
        <Button
          type="button"
          variant="secondary"
          aria-disabled={saving || index === last}
          ref={focusRef('move-down')}
          onClick={
            index === last ? () => {} : edit({ op: 'move', stepId: step.id, toIndex: index + 1 })
          }
        >
          <FormattedMessage id="routines.steps.moveDown" />
        </Button>
      </div>
      <form className="m-0 grid gap-2" onSubmit={submitField(setTime, 'time')}>
        <Label id={timeCaptionId} htmlFor={`step-${step.id}-time`}>
          <FormattedMessage id="routines.steps.timeField" />
        </Label>
        <div className="flex flex-wrap gap-2">
          {/* Keyed on the stored time, not the form: "Geen tijd" keeps focus after a save. */}
          <Input
            key={`time-${step.time ?? ''}`}
            type="time"
            id={`step-${step.id}-time`}
            name="time"
            defaultValue={step.time ?? ''}
            className="w-auto"
            onBlur={saveOnLeave(setTime)}
            onKeyDown={enterSubmits}
          />
          <Button
            type="button"
            variant="secondary"
            aria-disabled={saving || step.time === null}
            onClick={
              step.time === null ? () => {} : edit({ op: 'set-time', stepId: step.id, time: null })
            }
          >
            <FormattedMessage id="routines.steps.clearTime" />
          </Button>
        </div>
      </form>
      <div>
        <Button
          type="button"
          variant="danger"
          className="bg-transparent text-danger hover:bg-danger/10"
          aria-disabled={saving || last === 0}
          onClick={last === 0 ? () => {} : edit({ op: 'remove', stepId: step.id })}
        >
          <FormattedMessage id="routines.steps.remove" />
        </Button>
      </div>
      <Collapsible className="grid gap-2">
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost" className="group justify-start px-3">
            <FormattedMessage id="cards.moreOptions" />
            <ChevronDown
              aria-hidden
              className="transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
            />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="grid gap-1 ps-3">
          <div>
            <Button
              type="button"
              variant="secondary"
              aria-disabled={saving}
              ref={focusRef('use-photo')}
              onClick={when(() => actions.onOpenPicker({ kind: 'photo', stepId: step.id }))}
            >
              <FormattedMessage id="routines.steps.usePhoto" />
            </Button>
          </div>
          <label className={CHECK}>
            <input
              type="checkbox"
              id={`step-${step.id}-done-box`}
              checked={step.doneBox}
              aria-disabled={saving}
              onChange={edit({ op: 'set-done-box', stepId: step.id, value: !step.doneBox })}
            />
            <FormattedMessage id="routines.steps.doneBox" />
          </label>
          <label className={CHECK}>
            <input
              type="checkbox"
              id={`step-${step.id}-location-copy`}
              checked={step.locationCopy}
              aria-disabled={saving}
              onChange={edit({
                op: 'set-location-copy',
                stepId: step.id,
                value: !step.locationCopy,
              })}
            />
            <FormattedMessage id="routines.steps.locationCopy" />
          </label>
        </CollapsibleContent>
      </Collapsible>
      <div>
        <Button
          type="button"
          variant="secondary"
          onClick={(event?: MouseEvent<HTMLButtonElement>) => close(event?.currentTarget)}
        >
          <FormattedMessage id="cards.done" />
        </Button>
      </div>
    </div>
  );

  return (
    <li
      className={cn(
        'group/card relative rounded-xl border border-line text-ink',
        unsure ? 'bg-unsure-soft' : 'bg-surface',
        DRAG_MARKS,
      )}
      onKeyDown={open ? escapeCloses : undefined}
    >
      <span id={nameId} hidden>
        <FormattedMessage id="cards.open" values={{ label: <bdi>{step.label}</bdi> }} />
      </span>
      {/* The button holds only the label, so its name ("<label> wijzigen") contains all of
          its visible text (WCAG 2.5.3); its ::after covers the whole row, so the picto, the
          time and the chevron open the card too. The handle sits above that layer. */}
      <div
        className={cn(
          'relative flex items-center gap-3 rounded-xl p-3',
          !unsure && 'has-[button:hover]:bg-accent-soft',
          'group-data-[drag=lifted]/card:bg-accent-soft',
        )}
      >
        {props.handle ? <div className="relative z-10 shrink-0">{props.handle}</div> : null}
        <Picto draft={draft} step={step} className="size-14" />
        <div className="grid min-w-0 flex-1">
          <button
            type="button"
            className="m-0 flex min-h-12 w-full min-w-0 cursor-pointer items-center rounded-none border-0 bg-transparent p-0 text-start font-sans font-semibold text-ink after:absolute after:inset-0 after:rounded-xl after:content-[''] focus-visible:outline-none focus-visible:after:outline-3 focus-visible:after:outline-offset-2 focus-visible:after:outline-accent"
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            data-slot="card-button"
            aria-labelledby={nameId}
            aria-describedby={[
              step.time === null ? null : timeId,
              pictoId,
              step.flagged && flaggedId,
            ]
              .filter(Boolean)
              .join(' ')}
            ref={focusRef('step')}
            onClick={(event?: MouseEvent<HTMLButtonElement>) => {
              if (open) close(event?.currentTarget);
              else actions.onOpenCard(step.id);
            }}
          >
            <bdi data-slot="step-label">{step.label}</bdi>
          </button>
          {step.time === null ? null : (
            <time id={timeId} dateTime={step.time}>
              {formatStepTime(step.time, draft.locale)}
            </time>
          )}
          <span id={pictoId} className="sr-only">
            <PictoName draft={draft} step={step} />
          </span>
        </div>
        <ChevronDown
          aria-hidden
          className={cn(
            'size-6 shrink-0 transition-transform motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        />
      </div>
      {step.flagged ? (
        <p id={flaggedId} className="m-0 px-3 pb-2 text-sm text-unsure-ink">
          <FormattedMessage id="routines.steps.flagged" />
        </p>
      ) : null}
      {candidates}
      {open ? panel : null}
    </li>
  );
}
