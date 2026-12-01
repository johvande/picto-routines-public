import { useEffect, useState } from 'react';
import { FormattedMessage } from 'react-intl';
import { fetchCredits, type Credit } from './credits-api';

// Credits page (PIC-07): every enabled symbol set with its licence and attribution, read
// from the database through GET /v1/credits. Set names and credit lines are data, not UI
// text, so they are shown as the API returns them.

export type CreditsState =
  { status: 'loading' } | { status: 'error' } | { status: 'loaded'; sets: Credit[] };

export function CreditsList({ state }: { state: CreditsState }) {
  if (state.status === 'loading') {
    return (
      <p aria-busy="true">
        <FormattedMessage id="credits.loading" />
      </p>
    );
  }
  if (state.status === 'error') {
    return (
      <p role="alert">
        <FormattedMessage id="credits.error" />
      </p>
    );
  }
  if (state.sets.length === 0) {
    return (
      <p>
        <FormattedMessage id="credits.empty" />
      </p>
    );
  }
  return (
    <ul>
      {state.sets.map((set) => (
        <li key={`${set.setId}@${set.setVersion}`}>
          <h2>{set.name}</h2>
          <p>{set.attribution}</p>
          <p>
            <FormattedMessage id="credits.licence" values={{ licence: set.licence }} />
          </p>
          <p>
            <FormattedMessage id="credits.version" values={{ version: set.setVersion }} />
          </p>
          {set.sourceUrl ? (
            <p>
              <a href={set.sourceUrl} rel="noopener noreferrer">
                <FormattedMessage id="credits.source" />
              </a>
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function CreditsPage({ fetchImpl }: { fetchImpl?: typeof fetch }) {
  const [state, setState] = useState<CreditsState>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    fetchCredits(fetchImpl).then(
      (sets) => active && setState({ status: 'loaded', sets }),
      () => active && setState({ status: 'error' }),
    );
    return () => {
      active = false;
    };
  }, [fetchImpl]);

  return (
    <main>
      <h1>
        <FormattedMessage id="credits.title" />
      </h1>
      <p>
        <FormattedMessage id="credits.intro" />
      </p>
      <CreditsList state={state} />
      <p>
        <a href="/">
          <FormattedMessage id="credits.back" />
        </a>
      </p>
    </main>
  );
}
