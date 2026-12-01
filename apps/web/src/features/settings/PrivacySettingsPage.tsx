import {
  PROVIDER_NAME_MESSAGE_IDS,
  optInWordingLocale,
  type MessageId,
  type OptInId,
  type OptInLocale,
} from '@picto/i18n';
import { useEffect, useState } from 'react';
import { FormattedDate, FormattedMessage, useIntl } from 'react-intl';
import { DocumentTitle } from '../../DocumentTitle';
import {
  changeOptIn,
  fetchPrivacySettings,
  type ChangeOptInResult,
  type PrivacySettings,
  type ProviderListing,
} from './privacy-api';
import { OwnAiKeySection } from './OwnAiKeySection';

// Privacy settings (S-21): two separate, revocable opt-ins, both off until the parent turns
// them on. (a) Providers outside the EU (PRV-04), shown with the provider list the API reads
// from the router config. (b) Helping to improve the app (PRV-06). Placeholder wording,
// marked as awaiting legal review. Every change sends the wording version, its language and
// the revision of the state shown; when the setting changed elsewhere meanwhile (409
// conflict) the page reloads it and says so. While a change is saved the buttons stay
// focusable (aria-disabled, aria-busy) and ignore clicks; a failure moves focus to the alert.

export type PrivacySettingsState =
  | { status: 'loading' }
  | { status: 'login-required' }
  | { status: 'error' }
  | {
      status: 'ready';
      settings: PrivacySettings;
      /** The opt-in whose change is being saved; both buttons wait. */
      busy?: OptInId;
      error?: 'failed' | 'outdated' | 'conflict';
    };

/** The state after the change request for `optIn` answered (a conflict reloads first). */
export function stateAfterChange(
  settings: PrivacySettings,
  optIn: OptInId,
  result: Exclude<ChangeOptInResult, 'conflict'>,
): PrivacySettingsState {
  if (result === 'login-required') return { status: result };
  if (result === 'outdated' || result === 'failed') {
    return { status: 'ready', settings, error: result };
  }
  return {
    status: 'ready',
    settings: { ...settings, optIns: { ...settings.optIns, [optIn]: result.optIn } },
  };
}

/**
 * Saves one change based on the state shown. When the setting changed elsewhere meanwhile,
 * nothing is saved: the current state is loaded and the page says the setting changed.
 */
export async function saveOptInChange(
  settings: PrivacySettings,
  optIn: OptInId,
  granted: boolean,
  locale: OptInLocale,
  fetchImpl?: typeof fetch,
): Promise<PrivacySettingsState> {
  const revision = settings.optIns[optIn].revision;
  const result = await changeOptIn(optIn, granted, revision, locale, fetchImpl);
  if (result !== 'conflict') return stateAfterChange(settings, optIn, result);
  try {
    const fresh = await fetchPrivacySettings(fetchImpl);
    if (fresh === 'login-required') return { status: fresh };
    return { status: 'ready', settings: fresh, error: 'conflict' };
  } catch {
    return { status: 'error' };
  }
}

/** Ref callback that moves keyboard and screen reader focus to the element. */
const focusElement = (element: HTMLElement | null) => element?.focus();

const ERROR_MESSAGES = {
  failed: 'settings.privacy.errorSave',
  outdated: 'settings.privacy.outdated',
  conflict: 'settings.privacy.conflict',
} as const satisfies Record<
  NonNullable<Extract<PrivacySettingsState, { status: 'ready' }>['error']>,
  MessageId
>;

type Ids = {
  title: MessageId;
  body: MessageId;
  revokeNote: MessageId;
  grant: MessageId;
  revoke: MessageId;
};

const MESSAGES: Record<OptInId, Ids> = {
  'non-eu-providers': {
    title: 'settings.optIn.nonEu.title',
    body: 'settings.optIn.nonEu.body',
    revokeNote: 'settings.optIn.nonEu.revokeNote',
    grant: 'settings.optIn.nonEu.grant',
    revoke: 'settings.optIn.nonEu.revoke',
  },
  'model-improvement': {
    title: 'settings.optIn.improve.title',
    body: 'settings.optIn.improve.body',
    revokeNote: 'settings.optIn.improve.revokeNote',
    grant: 'settings.optIn.improve.grant',
    revoke: 'settings.optIn.improve.revoke',
  },
};

const isKnownProvider = (id: string): id is keyof typeof PROVIDER_NAME_MESSAGE_IDS =>
  Object.hasOwn(PROVIDER_NAME_MESSAGE_IDS, id);

function ProviderItem({ provider }: { provider: ProviderListing }) {
  // An ID without a display name still shows, as the ID, isolated from the text around it.
  const name = isKnownProvider(provider.id) ? (
    <FormattedMessage id={PROVIDER_NAME_MESSAGE_IDS[provider.id]} />
  ) : (
    <bdi>{provider.id}</bdi>
  );
  return (
    <li>
      <FormattedMessage
        id="settings.providers.item"
        values={{
          name,
          region: (
            <FormattedMessage
              id={
                provider.region === 'eu'
                  ? 'settings.providers.regionEu'
                  : 'settings.providers.regionNonEu'
              }
            />
          ),
          status: (
            <FormattedMessage
              id={provider.enabled ? 'settings.providers.inUse' : 'settings.providers.notInUse'}
            />
          ),
        }}
      />
    </li>
  );
}

function ProviderList({ providers }: { providers: ProviderListing[] }) {
  if (providers.length === 0) {
    return (
      <p>
        <FormattedMessage id="settings.providers.empty" />
      </p>
    );
  }
  return (
    <>
      <p>
        <FormattedMessage id="settings.optIn.nonEu.providers" />
      </p>
      <ul>
        {providers.map((p) => (
          <ProviderItem key={p.id} provider={p} />
        ))}
      </ul>
    </>
  );
}

function OptInSection({
  optIn,
  settings,
  busy,
  onChange,
}: {
  optIn: OptInId;
  settings: PrivacySettings;
  /** The opt-in whose change is being saved, if any. */
  busy: OptInId | undefined;
  onChange: (optIn: OptInId, granted: boolean) => void;
}) {
  const ids = MESSAGES[optIn];
  const setting = <FormattedMessage id={ids.title} />;
  const state = settings.optIns[optIn];
  const headingId = `opt-in-${optIn}`;
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId}>
        <FormattedMessage id={ids.title} />
      </h2>
      <p>
        <FormattedMessage id={ids.body} />
      </p>
      {optIn === 'non-eu-providers' ? <ProviderList providers={settings.providers} /> : null}
      <p>
        <FormattedMessage id={ids.revokeNote} />
      </p>
      <p role="status">
        {state.granted && state.changedAt ? (
          <FormattedMessage
            id="settings.privacy.statusOn"
            values={{
              setting,
              changedAt: (
                <FormattedDate value={state.changedAt} dateStyle="medium" timeStyle="short" />
              ),
            }}
          />
        ) : (
          <FormattedMessage id="settings.privacy.statusOff" values={{ setting }} />
        )}
        {state.outdatedGrant ? (
          <>
            {' '}
            <FormattedMessage id="settings.privacy.outdatedGrant" />
          </>
        ) : null}
      </p>
      {/* Not `disabled`: the button keeps focus while the change is saved. */}
      <button
        type="button"
        aria-disabled={busy ? true : undefined}
        aria-busy={busy === optIn ? true : undefined}
        onClick={() => {
          if (!busy) onChange(optIn, !state.granted);
        }}
      >
        <FormattedMessage id={state.granted ? ids.revoke : ids.grant} />
      </button>
    </section>
  );
}

const BackLink = () => (
  <p>
    <a href="/">
      <FormattedMessage id="settings.privacy.back" />
    </a>
  </p>
);

export function PrivacySettingsView({
  state,
  onChange,
  fetchImpl,
}: {
  state: PrivacySettingsState;
  onChange: (optIn: OptInId, granted: boolean) => void;
  /** For the own AI key section (ADR-0089); tests inject a fake. */
  fetchImpl?: typeof fetch;
}) {
  let body;
  if (state.status === 'ready') {
    body = (
      <>
        <p>
          <FormattedMessage id="settings.privacy.intro" />
        </p>
        <p>
          <strong>
            <FormattedMessage id="settings.privacy.draftNotice" />
          </strong>
        </p>
        {state.error ? (
          <p role="alert" tabIndex={-1} ref={focusElement}>
            <FormattedMessage id={ERROR_MESSAGES[state.error]} />
          </p>
        ) : null}
        <OptInSection
          optIn="non-eu-providers"
          settings={state.settings}
          busy={state.busy}
          onChange={onChange}
        />
        <OwnAiKeySection
          nonEuGranted={state.settings.optIns['non-eu-providers'].granted}
          {...(fetchImpl && { fetchImpl })}
        />
        <OptInSection
          optIn="model-improvement"
          settings={state.settings}
          busy={state.busy}
          onChange={onChange}
        />
      </>
    );
  } else if (state.status === 'loading') {
    body = (
      <p aria-busy="true">
        <FormattedMessage id="settings.privacy.loading" />
      </p>
    );
  } else if (state.status === 'login-required') {
    body = (
      <p>
        <FormattedMessage id="settings.privacy.loginRequired" />{' '}
        <a href="/login">
          <FormattedMessage id="settings.privacy.login" />
        </a>
      </p>
    );
  } else {
    body = (
      <p role="alert">
        <FormattedMessage id="settings.privacy.error" />
      </p>
    );
  }
  return (
    <main>
      <DocumentTitle id="documentTitle.privacySettings" />
      <h1>
        <FormattedMessage id="settings.privacy.title" />
      </h1>
      {body}
      <BackLink />
    </main>
  );
}

export function PrivacySettingsPage({ fetchImpl }: { fetchImpl?: typeof fetch }) {
  const [state, setState] = useState<PrivacySettingsState>({ status: 'loading' });
  // The language of the opt-in wording on screen, stored with every change.
  const locale = optInWordingLocale(useIntl().locale);

  useEffect(() => {
    let active = true;
    fetchPrivacySettings(fetchImpl).then(
      (result) => {
        if (!active) return;
        setState(
          result === 'login-required' ? { status: result } : { status: 'ready', settings: result },
        );
      },
      () => active && setState({ status: 'error' }),
    );
    return () => {
      active = false;
    };
  }, [fetchImpl]);

  const onChange = (optIn: OptInId, granted: boolean) => {
    if (state.status !== 'ready' || state.busy) return;
    const settings = state.settings;
    setState({ status: 'ready', settings, busy: optIn });
    void saveOptInChange(settings, optIn, granted, locale, fetchImpl).then(setState);
  };

  return (
    <PrivacySettingsView state={state} onChange={onChange} {...(fetchImpl && { fetchImpl })} />
  );
}
