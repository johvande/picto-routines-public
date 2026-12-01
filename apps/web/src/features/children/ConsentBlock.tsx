import type { FormEvent } from 'react';
import { FormattedMessage } from 'react-intl';
import type { Child } from './children-api';

// The consent before the first routine for a child (PRV-02): the placeholder wording, marked
// as awaiting legal review, an unticked checkbox the parent must tick, the error and the
// submit. Shown on the child start page and inline on the type screen, with the same wording
// and the same consent request (the caller sends giveConsent with consentWordingLocale).
// Plain elements without classes: the child start page keeps its look, and the type screen
// styles the block from its container. The nickname sits in <bdi>.

interface ConsentBlockProps {
  child: Child;
  error?: 'failed' | 'outdated';
  /** The consent request runs: the submit keeps focus (aria-disabled) and does nothing. */
  busy?: boolean;
  onConsent: () => void;
  /** An id for the body paragraph, so a container can be named by it. */
  bodyId?: string;
}

export function ConsentBlock({ child, error, busy, onConsent, bodyId }: ConsentBlockProps) {
  const nickname = <bdi>{child.nickname}</bdi>;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (new FormData(event.currentTarget).get('consent') === 'yes') onConsent();
  };
  return (
    <>
      <p>
        <strong>
          <FormattedMessage id="children.consent.draftNotice" />
        </strong>
      </p>
      <p id={bodyId}>
        <FormattedMessage id="children.consent.body" values={{ nickname }} />
      </p>
      <p>
        <FormattedMessage id="children.consent.withdraw" values={{ nickname }} />
      </p>
      <form onSubmit={submit}>
        <p>
          <input id="child-consent" name="consent" type="checkbox" value="yes" required />{' '}
          <label htmlFor="child-consent">
            <FormattedMessage id="children.consent.checkbox" values={{ nickname }} />
          </label>
        </p>
        {error ? (
          <p role="alert">
            <FormattedMessage
              id={
                error === 'outdated' ? 'children.consent.outdated' : 'children.consent.errorFailed'
              }
            />
          </p>
        ) : null}
        {/* Only while busy, so the child start page renders exactly as before. */}
        <button type="submit" aria-disabled={busy ? true : undefined}>
          <FormattedMessage id="children.consent.submit" />
        </button>
      </form>
    </>
  );
}
