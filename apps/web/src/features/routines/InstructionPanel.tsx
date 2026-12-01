import type { FormEvent } from 'react';
import { FormattedMessage } from 'react-intl';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { formatStepTime } from './editor-state';
import type { DiffEntry, PatchState } from './patch-flow';
import type { PatchError } from './routines-api';

// Edit by instruction (S-30, LLM-08): one sentence ("same as yesterday, but swimming after
// school") gives a proposed change, listed step by step before anything is stored (ADR-0018).
// "Apply" stores it as the next version, "Cancel" drops it. Kit controls on native elements (A11Y-01);
// buttons use aria-disabled so they keep focus while work runs. Labels sit in <bdi>.

/** routine-patch instruction limit (MAX_INSTRUCTION_CHARS in the API and packages/llm). */
const MAX_INSTRUCTION_LENGTH = 1000;

const ERROR_MESSAGES = {
  invalid: 'routines.instruction.error.invalid',
  conflict: 'routines.instruction.error.conflict',
  'text-not-enabled': 'routines.error.textNotEnabled',
  'quota-exceeded': 'routines.error.quotaExceeded',
  'parse-failed': 'routines.instruction.error.parseFailed',
  refused: 'routines.instruction.error.refused',
  unavailable: 'routines.error.unavailable',
  'login-required': 'routines.editor.loginRequired',
  'consent-required': 'routines.error.consentRequired',
  failed: 'routines.error.failed',
} as const satisfies Record<PatchError, string>;

/** The value of a named form control, read without FormData so tests need no DOM. */
const fieldValue = (form: HTMLFormElement, name: string): string => {
  const item = form.elements.namedItem(name) as { value?: unknown } | null;
  return typeof item?.value === 'string' ? item.value : '';
};

function DiffLine({ entry, locale }: { entry: DiffEntry; locale: string }) {
  switch (entry.kind) {
    case 'added':
    case 'removed':
    case 'moved':
      return (
        <FormattedMessage
          id={`routines.instruction.${entry.kind}`}
          values={{ label: <bdi>{entry.step.label}</bdi> }}
        />
      );
    case 'picture':
      return (
        <FormattedMessage
          id={
            entry.step.symbol.kind === 'unresolved'
              ? 'routines.instruction.pictureUnresolved'
              : 'routines.instruction.picture'
          }
          values={{ label: <bdi>{entry.step.label}</bdi> }}
        />
      );
    case 'renamed':
      return (
        <FormattedMessage
          id="routines.instruction.renamed"
          values={{
            before: <bdi>{entry.before.label}</bdi>,
            after: <bdi>{entry.after.label}</bdi>,
          }}
        />
      );
    case 'time':
      return entry.time === null ? (
        <FormattedMessage
          id="routines.instruction.timeRemoved"
          values={{ label: <bdi>{entry.step.label}</bdi> }}
        />
      ) : (
        <FormattedMessage
          id="routines.instruction.timeSet"
          values={{
            label: <bdi>{entry.step.label}</bdi>,
            time: formatStepTime(entry.time, locale),
          }}
        />
      );
  }
}

const entryKey = (entry: DiffEntry) =>
  `${entry.kind}-${entry.kind === 'renamed' ? entry.after.id : entry.step.id}`;

/** A new or renamed step whose label the label check flagged (LLM-09). */
const isFlagged = (entry: DiffEntry) =>
  (entry.kind === 'added' && entry.step.flagged) ||
  (entry.kind === 'renamed' && entry.after.flagged);

export function InstructionPanel({
  state,
  locale,
  disabled,
  onPropose,
  onApply,
  onCancel,
}: {
  state: PatchState;
  locale: string;
  /** A hand edit is being saved: the version on screen is about to change. */
  disabled: boolean;
  onPropose: (instruction: string) => void;
  onApply: () => void;
  onCancel: () => void;
}) {
  const busy = state.status === 'busy' || (state.status === 'proposed' && state.applying);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!busy && !disabled) onPropose(fieldValue(event.currentTarget, 'instruction'));
  };

  let status = null;
  if (state.status === 'busy') status = <FormattedMessage id="routines.instruction.busy" />;
  if (state.status === 'proposed' && state.applying) {
    status = <FormattedMessage id="routines.instruction.applying" />;
  }
  if (state.status === 'applied') {
    status = (
      <FormattedMessage id="routines.instruction.applied" values={{ version: state.version }} />
    );
  }

  return (
    <section
      className="instruction-panel grid gap-3 rounded-xl border border-line bg-surface p-4 font-sans text-ink"
      aria-labelledby="instruction-title"
    >
      {/* The pill that opens the panel shows this name; the heading names the region. */}
      <h3 id="instruction-title" className="sr-only">
        <FormattedMessage id="routines.instruction.title" />
      </h3>
      <form className="grid gap-2" onSubmit={submit}>
        <Label className="flex-row" htmlFor="routine-instruction">
          <FormattedMessage id="routines.instruction.label" />
        </Label>
        <Textarea
          id="routine-instruction"
          name="instruction"
          required
          maxLength={MAX_INSTRUCTION_LENGTH}
          rows={3}
          aria-describedby="routine-instruction-hint"
        />
        <p id="routine-instruction-hint" className="m-0 text-sm text-muted">
          <FormattedMessage id="routines.instruction.hint" />
        </p>
        <Button
          type="submit"
          variant="secondary"
          className="justify-self-start"
          aria-disabled={busy || disabled}
        >
          <FormattedMessage id="routines.instruction.submit" />
        </Button>
      </form>
      <p role="status" aria-live="polite" className="m-0">
        {status}
      </p>
      {state.status === 'error' ? (
        <p role="alert" className="m-0 text-danger">
          <FormattedMessage id={ERROR_MESSAGES[state.error]} />
        </p>
      ) : null}
      {state.status === 'proposed' ? (
        <section
          className="instruction-diff grid gap-3 border-t border-line pt-3"
          aria-labelledby="instruction-diff-title"
        >
          <h4 id="instruction-diff-title" className="m-0 text-base font-semibold">
            <FormattedMessage id="routines.instruction.diffTitle" />
          </h4>
          {state.diff.length === 0 ? (
            <p className="m-0">
              <FormattedMessage id="routines.instruction.noChange" />
            </p>
          ) : (
            <ul className="m-0 grid gap-1 ps-5">
              {state.diff.map((entry) => (
                <li key={entryKey(entry)} className={`instruction-diff-${entry.kind}`}>
                  <DiffLine entry={entry} locale={locale} />
                </li>
              ))}
            </ul>
          )}
          {state.diff.some(isFlagged) ? (
            <p className="m-0 text-unsure-ink">
              <FormattedMessage id="routines.instruction.flagged" />
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              aria-disabled={busy || disabled || state.diff.length === 0}
              onClick={() => {
                if (!busy && !disabled && state.diff.length > 0) onApply();
              }}
            >
              <FormattedMessage id="routines.instruction.apply" />
            </Button>
            <Button
              type="button"
              variant="secondary"
              aria-disabled={state.applying}
              onClick={() => {
                if (!state.applying) onCancel();
              }}
            >
              <FormattedMessage id="routines.instruction.cancel" />
            </Button>
          </div>
        </section>
      ) : null}
    </section>
  );
}
