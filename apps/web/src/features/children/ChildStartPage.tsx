import { consentWordingLocale } from '@picto/i18n';
import { useEffect, useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { DocumentTitle } from '../../DocumentTitle';
import { ConsentBlock } from './ConsentBlock';
import { fetchChild, giveConsent, type Child, type ConsentResult } from './children-api';

// Start of a routine for one child (S-20). Before the first routine for a child the parent
// sees the consent screen (PRV-02): placeholder wording, marked as awaiting legal review,
// and an unticked checkbox they must tick. The API refuses routines without the consent,
// so this screen is not the only guard. The ready screen links to the routine editor (S-22).
// Nicknames sit in <bdi>, so a right-to-left or mixed-direction nickname cannot reorder the
// text around it.

export type ChildStartState =
  | { status: 'loading' }
  | { status: 'login-required' }
  | { status: 'not-found' }
  | { status: 'error' }
  | { status: 'consent'; child: Child; error?: 'failed' | 'outdated' }
  /** `justConsented`: consent was given on this page, so focus moves to the heading. */
  | { status: 'ready'; child: Child; justConsented?: boolean };

/** The state after the consent request answered. */
export function stateAfterConsent(child: Child, result: ConsentResult): ChildStartState {
  if (result === 'given') {
    return {
      status: 'ready',
      child: { ...child, consent: { ...child.consent, given: true } },
      justConsented: true,
    };
  }
  if (result === 'not-found' || result === 'login-required') return { status: result };
  return { status: 'consent', child, error: result };
}

/** Ref callback that moves keyboard and screen reader focus to the element. */
const focusElement = (element: HTMLElement | null) => element?.focus();

const BackLink = () => (
  <p>
    <a href="/children">
      <FormattedMessage id="children.back" />
    </a>
  </p>
);

function ConsentForm({
  child,
  error,
  onConsent,
}: {
  child: Child;
  error?: 'failed' | 'outdated';
  onConsent: () => void;
}) {
  return (
    <main>
      <DocumentTitle id="documentTitle.childConsent" />
      <h1>
        <FormattedMessage
          id="children.consent.title"
          values={{ nickname: <bdi>{child.nickname}</bdi> }}
        />
      </h1>
      <ConsentBlock child={child} error={error} onConsent={onConsent} />
      <BackLink />
    </main>
  );
}

export function ChildStartView({
  state,
  onConsent,
}: {
  state: ChildStartState;
  onConsent: () => void;
}) {
  if (state.status === 'consent') {
    return <ConsentForm child={state.child} error={state.error} onConsent={onConsent} />;
  }
  if (state.status === 'ready') {
    // Links and buttons are inline-flex (app.css), which drops the space between text and the
    // <bdi>: the <span> around each message keeps it one line of text ("voor Lukas").
    const nickname = <bdi>{state.child.nickname}</bdi>;
    return (
      <main>
        <DocumentTitle id="documentTitle.childReady" />
        <h1 tabIndex={-1} ref={state.justConsented ? focusElement : undefined}>
          <FormattedMessage id="children.ready.title" values={{ nickname }} />
        </h1>
        <p role="status">
          <FormattedMessage id="children.ready.body" />
        </p>
        <p>
          <a href={`/?child=${encodeURIComponent(state.child.id)}`}>
            <span>
              <FormattedMessage id="children.ready.makeRoutine" values={{ nickname }} />
            </span>
          </a>
        </p>
        <p>
          <a href={`/children/${encodeURIComponent(state.child.id)}/routines`}>
            <span>
              <FormattedMessage id="children.ready.savedRoutines" values={{ nickname }} />
            </span>
          </a>
        </p>
        <p>
          <a href={`/children/${encodeURIComponent(state.child.id)}/pdfs`}>
            <span>
              <FormattedMessage id="children.ready.storedPdfs" values={{ nickname }} />
            </span>
          </a>
        </p>
        <BackLink />
      </main>
    );
  }
  let body;
  if (state.status === 'loading') {
    body = (
      <p aria-busy="true">
        <FormattedMessage id="children.loading" />
      </p>
    );
  } else if (state.status === 'login-required') {
    body = (
      <p>
        <FormattedMessage id="children.loginRequired" />{' '}
        <a href="/login">
          <FormattedMessage id="children.login" />
        </a>
      </p>
    );
  } else if (state.status === 'not-found') {
    body = (
      <p role="alert">
        <FormattedMessage id="children.notFound" />
      </p>
    );
  } else {
    body = (
      <p role="alert">
        <FormattedMessage id="children.error" />
      </p>
    );
  }
  return (
    <main>
      <DocumentTitle id="documentTitle.childStart" />
      <h1>
        <FormattedMessage id="children.title" />
      </h1>
      {body}
      <BackLink />
    </main>
  );
}

export function ChildStartPage({
  childId,
  fetchImpl,
}: {
  childId: string;
  fetchImpl?: typeof fetch;
}) {
  const [state, setState] = useState<ChildStartState>({ status: 'loading' });
  // The language of the consent wording on screen, stored with the consent.
  const locale = consentWordingLocale(useIntl().locale);

  useEffect(() => {
    let active = true;
    fetchChild(childId, fetchImpl).then(
      (result) => {
        if (!active) return;
        if (result === 'not-found' || result === 'login-required') {
          setState({ status: result });
        } else {
          setState({ status: result.consent.given ? 'ready' : 'consent', child: result });
        }
      },
      () => active && setState({ status: 'error' }),
    );
    return () => {
      active = false;
    };
  }, [childId, fetchImpl]);

  const onConsent = () => {
    if (state.status !== 'consent') return;
    const child = state.child;
    void giveConsent(child.id, locale, fetchImpl).then((result) =>
      setState(stateAfterConsent(child, result)),
    );
  };

  return <ChildStartView state={state} onConsent={onConsent} />;
}
