import { useEffect, useRef, useState, type FormEvent } from 'react';
import { FormattedMessage } from 'react-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  AGE_BANDS,
  AGE_BAND_MESSAGES,
  NICKNAME_MAX_LENGTH,
  createChild,
  isAgeBand,
  nicknameLength,
  type Child,
} from './children-api';

// Add a child without leaving the type screen (web redesign story 2): a nickname and an
// optional age band, nothing else (DM-04). The nickname has no native maxLength: that counts
// UTF-16 code units and would cut the text silently, so the form checks the length in code
// points like the API and says so. Errors stay inline and the typed nickname stays.

type AddError = 'too-long' | 'invalid' | 'failed';

const ERROR_MESSAGES = {
  'too-long': 'type.addChild.tooLong',
  invalid: 'children.add.errorInvalid',
  failed: 'type.addChild.error',
} as const satisfies Record<AddError, string>;

/** Ref callback that moves keyboard and screen reader focus to the element. */
const focusElement = (element: HTMLElement | null) => element?.focus();

interface InlineAddChildProps {
  onAdded: (child: Child) => void;
  /** The session ended: the page shows its login-required state instead of an inline error. */
  onLoginRequired?: () => void;
  /** Shown as a cancel button; the form was opened from the child picker. */
  onCancel?: () => void;
  fetchImpl?: typeof fetch;
}

export function InlineAddChild({
  onAdded,
  onLoginRequired,
  onCancel,
  fetchImpl,
}: InlineAddChildProps) {
  const [error, setError] = useState<AddError>();
  const [adding, setAdding] = useState(false);
  // Marked at once, so a second submit in the same frame adds no second child.
  const running = useRef(false);
  // An answer that arrives after the form went (cancel, another screen) changes nothing.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (running.current) return;
    const form = new FormData(event.currentTarget);
    const raw = form.get('nickname');
    const nickname = typeof raw === 'string' ? raw : '';
    const ageBand = form.get('ageBand');
    if (nicknameLength(nickname) > NICKNAME_MAX_LENGTH) {
      setError('too-long');
      return;
    }
    running.current = true;
    setAdding(true);
    void createChild({ nickname, ageBand: isAgeBand(ageBand) ? ageBand : null }, fetchImpl).then(
      (result) => {
        running.current = false;
        if (!mounted.current) return;
        setAdding(false);
        if (typeof result === 'object') {
          setError(undefined);
          onAdded(result.child);
        } else if (result === 'login-required' && onLoginRequired) {
          onLoginRequired();
        } else {
          setError(result === 'invalid' ? 'invalid' : 'failed');
        }
      },
    );
  };

  const describedBy = error ? 'add-child-nickname-hint add-child-error' : 'add-child-nickname-hint';
  return (
    <form className="m-0 flex flex-col gap-3 rounded-xl bg-surface p-4 sm:p-6" onSubmit={submit}>
      <Label htmlFor="add-child-nickname" className="flex-row">
        <FormattedMessage id="children.add.nicknameLabel" />
      </Label>
      <Input
        // Opened from the picker: the picker went, so focus moves to the first field.
        ref={onCancel ? focusElement : undefined}
        id="add-child-nickname"
        name="nickname"
        type="text"
        required
        autoComplete="off"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
      />
      <p id="add-child-nickname-hint" className="m-0 text-muted">
        <FormattedMessage id="children.add.nicknameHint" />
      </p>
      <Label htmlFor="add-child-age-band" className="flex-row">
        <FormattedMessage id="children.add.ageBandLabel" />
      </Label>
      <select
        id="add-child-age-band"
        name="ageBand"
        defaultValue=""
        className="block min-h-12 w-full min-w-0 rounded-xl border border-line-strong bg-surface px-4 py-2 font-sans text-base text-ink focus-visible:border-accent focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <FormattedMessage id="children.add.ageBandNone">
          {(text) => <option value="">{text}</option>}
        </FormattedMessage>
        {AGE_BANDS.map((band) => (
          <FormattedMessage key={band} id={AGE_BAND_MESSAGES[band]}>
            {(text) => <option value={band}>{text}</option>}
          </FormattedMessage>
        ))}
      </select>
      {error ? (
        <p id="add-child-error" role="alert" className="m-0 text-danger">
          <FormattedMessage id={ERROR_MESSAGES[error]} values={{ max: NICKNAME_MAX_LENGTH }} />
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        {/* aria-disabled, not disabled: the button keeps focus while the child is added. */}
        <Button type="submit" aria-disabled={adding}>
          <FormattedMessage id="type.addChild.save" />
        </Button>
        {onCancel ? (
          // While the child is being saved, cancel waits too: the answer would select the
          // new child after the form went (Bugbot on #108).
          <Button
            type="button"
            variant="secondary"
            aria-disabled={adding}
            onClick={adding ? undefined : onCancel}
          >
            <FormattedMessage id="type.addChild.cancel" />
          </Button>
        ) : null}
      </div>
    </form>
  );
}
