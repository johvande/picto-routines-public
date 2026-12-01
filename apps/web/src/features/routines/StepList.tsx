import { ChevronDown, Plus } from 'lucide-react';
import { createRef, useState, type ReactNode } from 'react';
import { FormattedMessage } from 'react-intl';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { alternativesFor } from './alternatives';
import { DragHandle } from './DragHandle';
import type { FocusTarget, PickerTarget } from './editor-state';
import { PictoChoices } from './PictoChoices';
import { StepCard, focusInSteps } from './StepCard';
import {
  symbolKey,
  type Draft,
  type DraftStep,
  type EditError,
  type PickerItem,
  type StepEdit,
} from './routines-api';

// The steps of a draft (S-22) as cards (design 6.2) and their hand edits (S-23). Each step is a
// StepCard: closed it is one button, open (one at a time) it holds the step's tools and the
// other pictos the picker found for its label (the page searches, see openResults). A handle
// beside each card drags it to another place (DragHandle); Up and Down in the open card do the
// same from the keyboard. Above the
// cards: the drag hint and errors (the title and the save status are in the top bar); below
// them "Add a step" and "Change with a sentence", which opens the instruction panel in place.
// Each edit is saved by the page as a new version; while one saves, the controls stay
// focusable but do nothing (aria-disabled), so focus is never lost. A plain function without
// hooks, so tests can read its element tree.

export interface StepActions {
  onEdit: (edit: StepEdit) => void;
  onOpenPicker: (target: PickerTarget) => void;
  /** Opens a step's card in place (story 3); another open card closes. */
  onOpenCard: (stepId: string) => void;
  onCloseCard: () => void;
}

export const EDIT_ERROR_MESSAGES = {
  conflict: 'routines.edit.error.conflict',
  'last-step': 'routines.edit.error.lastStep',
  'too-many-steps': 'routines.edit.error.tooManySteps',
  'symbol-not-for-concept': 'routines.edit.error.symbolNotForConcept',
  'symbol-not-enabled': 'routines.edit.error.symbolNotEnabled',
  'photo-not-found': 'routines.edit.error.photoNotFound',
  'invalid-index': 'routines.edit.error.invalidIndex',
  'step-not-found': 'routines.edit.error.stepNotFound',
  invalid: 'routines.edit.error.invalid',
  'not-found': 'routines.edit.error.notFound',
  failed: 'routines.edit.error.failed',
  // The page shows the login state instead of the steps.
  'login-required': 'routines.editor.loginRequired',
} as const satisfies Record<EditError, string>;

/**
 * Focus on the steps title after a parse, and on a phone bring the cards up: there the type
 * screen fills the first screen, and focus alone stops scrolling as soon as the title peeks
 * in at the bottom, so the parent saw no change after "Kaartjes maken". On a wide screen the
 * steps sit beside the text box, near the top, and nothing moves.
 */
const revealSteps = (element: HTMLElement | null) => {
  if (!element) return;
  element.focus({ preventScroll: true });
  if (element.getBoundingClientRect().top < window.innerHeight * 0.4) return;
  // An instant jump, not a smooth scroll: no motion to switch off, and the page is still.
  element.scrollIntoView?.({ block: 'start' });
};

interface StepListProps {
  draft: Draft;
  actions: StepActions;
  justParsed?: boolean;
  /** An edit is being saved: the controls do nothing until it settles. */
  saving?: boolean;
  saveError?: EditError;
  /** Where focus goes once after the last edit. */
  focus?: FocusTarget;
  /** The step whose card is open. */
  openStepId?: string;
  /** The picker's search results for the open step's label, once they arrived. */
  openResults?: readonly PickerItem[];
  /** The change by one sentence (S-30), shown under "Change with a sentence". */
  instruction?: ReactNode;
  /** A change is being proposed or waits for apply: the panel stays open. */
  instructionPinned?: boolean;
}

/**
 * "Change with a sentence": a ghost pill that opens the instruction panel in place, closed at
 * first. While a change is pending the panel stays open, so a proposal is never hidden.
 */
function ChangeBySentence({ pinned, children }: { pinned: boolean; children: ReactNode }) {
  const [chosen, setChosen] = useState(false);
  const open = chosen || pinned;
  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => {
        if (!pinned) setChosen(next);
      }}
      className="mt-2 grid gap-3"
    >
      <CollapsibleTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className="group justify-self-start"
          aria-disabled={pinned || undefined}
        >
          <FormattedMessage id="routines.instruction.title" />
          <ChevronDown
            aria-hidden
            className="transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
          />
        </Button>
      </CollapsibleTrigger>
      {/* Mounted while closed, so a typed but unsent sentence survives a close and reopen. */}
      <CollapsibleContent forceMount className="data-[state=closed]:hidden">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

/** The other pictos for an open card: none while the search runs, failed or found nothing. */
function otherPictos(
  step: DraftStep,
  results: readonly PickerItem[] | undefined,
  saving: boolean,
  actions: StepActions,
) {
  const items = results ? alternativesFor(step, results) : [];
  if (items.length === 0) return undefined;
  return (
    <PictoChoices
      legend={
        <FormattedMessage id="cards.alternatives" values={{ label: <bdi>{step.label}</bdi> }} />
      }
      choices={items.map((item) => ({
        key: symbolKey(item.symbol),
        name: item.name,
        imageUrl: item.imageUrl,
      }))}
      saving={saving}
      onChoose={(key) => {
        const item = items.find((i) => symbolKey(i.symbol) === key);
        if (!item || saving) return;
        actions.onEdit({
          op: 'swap',
          stepId: step.id,
          conceptId: item.conceptId,
          symbol: item.symbol,
        });
      }}
    />
  );
}

export function StepList(props: StepListProps) {
  const { draft, actions, justParsed = false, saving = false, focus } = props;
  const last = draft.steps.length - 1;
  // Not a hook, so this stays a plain function; a drag reads it when it starts.
  const listRef = createRef<HTMLOListElement>();

  return (
    <section className="routine-steps" aria-labelledby="routine-steps-title">
      <h2 id="routine-steps-title" tabIndex={-1} ref={justParsed ? revealSteps : undefined}>
        <FormattedMessage id="routines.steps.title" />
      </h2>
      <p className="step-hint">
        <FormattedMessage id="routines.steps.dragHint" />
      </p>
      {props.saveError ? (
        <p role="alert">
          <FormattedMessage id={EDIT_ERROR_MESSAGES[props.saveError]} />
        </p>
      ) : null}
      <ol
        ref={listRef}
        aria-labelledby="routine-steps-title"
        className="m-0 grid list-none gap-3 p-0"
      >
        {draft.steps.map((step, index) => {
          const open = props.openStepId === step.id;
          return (
            <StepCard
              key={step.id}
              draft={draft}
              step={step}
              index={index}
              last={last}
              open={open}
              saving={saving}
              focus={focus}
              actions={actions}
              alternatives={
                open ? otherPictos(step, props.openResults, saving, actions) : undefined
              }
              handle={
                <DragHandle
                  label={step.label}
                  disabled={saving}
                  listRef={listRef}
                  index={index}
                  onDragTo={(toIndex) => {
                    if (saving || toIndex === index) return;
                    actions.onEdit({ op: 'move', stepId: step.id, toIndex });
                  }}
                />
              }
            />
          );
        })}
      </ol>
      <Button
        type="button"
        variant="secondary"
        className="mt-4"
        aria-disabled={saving}
        ref={focus?.stepId === '' && focus.control === 'add' ? focusInSteps : undefined}
        onClick={() => {
          if (!saving) actions.onOpenPicker({ kind: 'add' });
        }}
      >
        <Plus aria-hidden />
        <FormattedMessage id="routines.steps.add" />
      </Button>
      {props.instruction ? (
        <ChangeBySentence pinned={props.instructionPinned === true}>
          {props.instruction}
        </ChangeBySentence>
      ) : null}
    </section>
  );
}
