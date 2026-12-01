import type { FormEvent, ReactNode } from 'react';
import { FormattedMessage } from 'react-intl';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ChildPicker } from '../children/ChildPicker';
import type { Child } from '../children/children-api';
import type { DraftError } from './routines-api';

// The type screen (design 6.1, steps 1 and 2): "For: Lukas ▾", the question for that child,
// a large text box and "Make cards". While the cards are made the text stays visible (read
// only) with one calm status line: no spinner over the text and no progress bar. The button
// keeps focus (aria-disabled, not disabled) and a second submit does nothing.
// No hooks, so a test can call it as a function and reach the form's handler.

const DRAFT_ERROR_MESSAGES = {
  'invalid-text': 'routines.error.invalidText',
  'login-required': 'routines.editor.loginRequired',
  'consent-required': 'routines.error.consentRequired',
  'not-found': 'routines.error.notFound',
  'text-not-enabled': 'routines.error.textNotEnabled',
  'quota-exceeded': 'routines.error.quotaExceeded',
  'parse-failed': 'routines.error.parseFailed',
  unavailable: 'routines.error.unavailable',
  failed: 'routines.error.failed',
} as const satisfies Record<DraftError, string>;

/** The short tips under the text box; the full text is on the tips page (/guide). */
const TIPS = ['type.tips.item1', 'type.tips.item2', 'type.tips.item3'] as const;

/** The value of a named form control, read without FormData so tests need no DOM. */
const fieldValue = (form: HTMLFormElement, name: string): string => {
  const item = form.elements.namedItem(name) as { value?: unknown } | null;
  return typeof item?.value === 'string' ? item.value : '';
};

interface TypeScreenProps {
  children: readonly Child[];
  childId: string;
  /** The cards are being made. */
  busy: boolean;
  error?: DraftError;
  onSubmit: (childId: string, text: string) => void;
  onChildChange: (childId: string) => void;
  onAddChild: () => void;
  /** Shown between the picker and the heading: the consent for the selected child. */
  consent?: ReactNode;
  /**
   * The form that adds a child. With children it takes the picker's place (the text box and
   * its text stay); without children it shows under the heading and there is no text box yet.
   */
  addChild?: ReactNode;
  /** One-shot: the add form was cancelled, so focus returns to the picker. */
  focusPicker?: boolean;
}

export function TypeScreen({
  children,
  childId,
  busy,
  error,
  onSubmit,
  onChildChange,
  onAddChild,
  consent,
  addChild,
  focusPicker,
}: TypeScreenProps) {
  const selected = children.find((c) => c.id === childId);
  // The API refuses a draft without the child's consent (PRV-02): "Make cards" waits for it,
  // also when a draft was refused because the consent was withdrawn elsewhere.
  const blocked = !selected?.consent.given || error === 'consent-required';
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || blocked) return;
    onSubmit(childId, fieldValue(event.currentTarget, 'text'));
  };

  const headingClass = 'm-0 text-2xl leading-tight font-bold sm:text-3xl';
  if (children.length === 0) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4 bg-page py-4 font-sans text-ink">
        <h1 className={headingClass}>
          <FormattedMessage id="type.headingNoChild" />
        </h1>
        {addChild}
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4 bg-page py-4 font-sans text-ink">
      {addChild ?? (
        <ChildPicker
          children={children}
          childId={childId}
          disabled={busy}
          focus={focusPicker}
          onChange={onChildChange}
          onAddChild={onAddChild}
        />
      )}
      {consent}
      <h1 className={headingClass}>
        <FormattedMessage
          id="type.heading"
          values={{ nickname: <bdi>{selected?.nickname ?? ''}</bdi> }}
        />
      </h1>
      <form
        className="m-0 flex flex-col gap-3 rounded-xl bg-surface p-4 sm:p-6"
        aria-busy={busy}
        onSubmit={submit}
      >
        {/* The heading asks the question; the label names the box for assistive tech. */}
        <Label htmlFor="routine-text" className="sr-only">
          <FormattedMessage id="routines.editor.text" />
        </Label>
        <Textarea
          id="routine-text"
          name="text"
          required
          maxLength={4000}
          rows={8}
          readOnly={busy}
          aria-describedby="routine-text-hint"
          className="text-lg leading-relaxed"
        />
        <p id="routine-text-hint" className="m-0 text-muted">
          <FormattedMessage id="routines.editor.textHint" />
        </p>
        {/* Closed by default, so the screen stays calm; opening it keeps the typed text. */}
        <details className="text-muted">
          <summary className="cursor-pointer rounded-md py-3 font-semibold text-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accent">
            <FormattedMessage id="type.tips.summary" />
          </summary>
          <ul className="m-0 flex list-disc flex-col gap-1 ps-5">
            {TIPS.map((id) => (
              <li key={id}>
                <FormattedMessage id={id} />
              </li>
            ))}
          </ul>
          <p className="m-0 pt-2">
            <FormattedMessage id="type.tips.more" />
          </p>
        </details>
        {error ? (
          <p role="alert" className="m-0 text-danger">
            <FormattedMessage id={DRAFT_ERROR_MESSAGES[error]} />
          </p>
        ) : null}
        {/* Always present, so the text is announced when it appears. */}
        <p role="status" className="m-0">
          {busy ? <FormattedMessage id="routines.editor.busy" /> : null}
        </p>
        {/* aria-disabled, not disabled: the button keeps focus while the cards are made. */}
        <Button
          type="submit"
          size="lg"
          aria-disabled={busy || blocked}
          className="self-stretch sm:self-start"
        >
          <FormattedMessage id="routines.editor.submit" />
        </Button>
      </form>
    </div>
  );
}
