import type { MessageId } from '@picto/i18n';
import { useEffect, useId, useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import {
  fetchOwnAiSettings,
  removeOwnAiKey,
  saveOwnAiKey,
  testOwnAiKey,
  type OwnAiError,
  type OwnAiProvider,
  type OwnAiSettings,
} from './own-ai-api';

// A parent's own AI key (ADR-0089): Claude, Grok or Gemini instead of the app's own model in
// the EU. Shown on the privacy settings page under the non-EU opt-in, because it only works
// while that opt-in is on: the routine text then leaves the EU. The key field is a password
// field that is emptied after saving; the key never comes back from the API, only its last
// four characters. Nothing here stores the key in the browser.

const PROVIDER_NAMES = {
  anthropic: 'settings.ownAiProvider.anthropic',
  xai: 'settings.ownAiProvider.xai',
  gemini: 'settings.ownAiProvider.gemini',
} as const satisfies Record<OwnAiProvider, MessageId>;

const ERROR_MESSAGES = {
  'invalid-key': 'settings.ownAi.error.invalidKey',
  'rate-limited': 'settings.ownAi.error.rateLimited',
  unavailable: 'settings.ownAi.error.unavailable',
  'bad-response': 'settings.ownAi.error.badResponse',
  'key-format': 'settings.ownAi.error.keyFormat',
  'key-required': 'settings.ownAi.error.keyRequired',
  'opt-in': 'settings.ownAi.error.optIn',
  failed: 'settings.ownAi.error.failed',
} as const satisfies Record<OwnAiError, MessageId>;

type Notice =
  | { kind: 'saved' }
  | { kind: 'removed' }
  | { kind: 'testing' }
  | { kind: 'test-ok'; provider: OwnAiProvider }
  | { kind: 'error'; error: OwnAiError; provider: OwnAiProvider };

const focusElement = (element: HTMLElement | null) => element?.focus();

const firstModel = (settings: OwnAiSettings, provider: OwnAiProvider) =>
  settings.providers.find((p) => p.id === provider)?.models[0] ?? '';

export function OwnAiKeySection({
  nonEuGranted,
  fetchImpl,
  initial,
}: {
  /** The non-EU opt-in as the page shows it; the section reloads when it changes. */
  nonEuGranted: boolean;
  fetchImpl?: typeof fetch;
  /** Settings to show before the first load answers (static render tests). */
  initial?: OwnAiSettings;
}) {
  const intl = useIntl();
  const ids = useId();
  const [settings, setSettings] = useState<OwnAiSettings | 'loading' | 'error'>(
    initial ?? 'loading',
  );
  const [provider, setProvider] = useState<OwnAiProvider>(initial?.key?.provider ?? 'anthropic');
  const [model, setModel] = useState(
    initial
      ? (initial.key?.model ?? firstModel(initial, initial.key?.provider ?? 'anthropic'))
      : '',
  );
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | undefined>();

  const show = (next: OwnAiSettings) => {
    setSettings(next);
    const stored = next.key;
    const chosen = stored?.provider ?? 'anthropic';
    setProvider(chosen);
    setModel(stored?.model ?? firstModel(next, chosen));
  };

  useEffect(() => {
    let active = true;
    fetchOwnAiSettings(fetchImpl).then(
      (result) => {
        if (!active) return;
        if (result === 'login-required') setSettings('error');
        else show(result);
      },
      () => active && setSettings('error'),
    );
    return () => {
      active = false;
    };
  }, [fetchImpl, nonEuGranted]);

  if (settings === 'loading') return null;
  const headingId = `${ids}-heading`;
  if (settings === 'error') {
    return (
      <section aria-labelledby={headingId}>
        <h2 id={headingId}>
          <FormattedMessage id="settings.ownAi.title" />
        </h2>
        <p role="alert">
          <FormattedMessage id="settings.privacy.error" />
        </p>
      </section>
    );
  }

  const providerName = (id: OwnAiProvider) => intl.formatMessage({ id: PROVIDER_NAMES[id] });
  const models = settings.providers.find((p) => p.id === provider)?.models ?? [];
  const locked = !nonEuGranted;
  const run = async (work: () => Promise<void>) => {
    if (busy || locked) return;
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };

  const onSave = () =>
    run(async () => {
      const trimmed = key.trim();
      const result = await saveOwnAiKey(
        { provider, model, ...(trimmed && { key: trimmed }) },
        fetchImpl,
      );
      if ('error' in result) {
        setNotice({ kind: 'error', error: result.error, provider });
        return;
      }
      setKey('');
      show(result);
      setNotice({ kind: 'saved' });
    });

  const onTest = () =>
    run(async () => {
      setNotice({ kind: 'testing' });
      const result = await testOwnAiKey(fetchImpl);
      const stored = settings.key?.provider ?? provider;
      setNotice(
        'error' in result
          ? { kind: 'error', error: result.error, provider: stored }
          : { kind: 'test-ok', provider: stored },
      );
    });

  const stored = settings.key;
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId}>
        <FormattedMessage id="settings.ownAi.title" />
      </h2>
      <p>
        <FormattedMessage id="settings.ownAi.intro" />
      </p>
      <p>
        <FormattedMessage id="settings.ownAi.costs" />
      </p>
      <p role="status">
        {stored && settings.active ? (
          <FormattedMessage
            id="settings.ownAi.inUseOwn"
            values={{
              provider: providerName(stored.provider),
              model: <bdi>{stored.model}</bdi>,
              hint: <bdi>{stored.keyHint}</bdi>,
            }}
          />
        ) : stored ? (
          <FormattedMessage
            id="settings.ownAi.pausedOwn"
            values={{ provider: providerName(stored.provider) }}
          />
        ) : (
          <FormattedMessage id="settings.ownAi.inUseDefault" />
        )}
      </p>
      {locked ? (
        <p>
          <strong>
            <FormattedMessage id="settings.ownAi.needsOptIn" />
          </strong>
        </p>
      ) : (
        <p>
          <FormattedMessage id="settings.ownAi.fallbackNote" />
        </p>
      )}
      {/* Two separate live regions: a node that changes its role is not announced again. */}
      {notice && notice.kind === 'error' ? (
        <p key="error" role="alert" tabIndex={-1} ref={focusElement}>
          <FormattedMessage
            id={ERROR_MESSAGES[notice.error]}
            values={{ provider: providerName(notice.provider) }}
          />
        </p>
      ) : null}
      {notice && notice.kind !== 'error' ? (
        <p key="status" role="status">
          {notice.kind === 'saved' ? <FormattedMessage id="settings.ownAi.saved" /> : null}
          {notice.kind === 'removed' ? <FormattedMessage id="settings.ownAi.removed" /> : null}
          {notice.kind === 'testing' ? <FormattedMessage id="settings.ownAi.testing" /> : null}
          {notice.kind === 'test-ok' ? (
            <FormattedMessage
              id="settings.ownAi.testOk"
              values={{ provider: providerName(notice.provider) }}
            />
          ) : null}
        </p>
      ) : null}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void onSave();
        }}
      >
        <p>
          <label htmlFor={`${ids}-provider`}>
            <FormattedMessage id="settings.ownAi.provider" />
          </label>{' '}
          <select
            id={`${ids}-provider`}
            value={provider}
            disabled={locked}
            onChange={(event) => {
              const next = event.target.value as OwnAiProvider;
              setProvider(next);
              setModel(firstModel(settings, next));
            }}
          >
            {settings.providers.map((p) => (
              <option key={p.id} value={p.id}>
                {providerName(p.id)}
              </option>
            ))}
          </select>
        </p>
        <p>
          <label htmlFor={`${ids}-model`}>
            <FormattedMessage id="settings.ownAi.model" />
          </label>{' '}
          <select
            id={`${ids}-model`}
            value={model}
            disabled={locked}
            onChange={(event) => setModel(event.target.value)}
          >
            {models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </p>
        <p>
          <label htmlFor={`${ids}-key`}>
            <FormattedMessage id="settings.ownAi.key" />
          </label>{' '}
          <input
            id={`${ids}-key`}
            type="password"
            autoComplete="off"
            spellCheck={false}
            dir="ltr"
            value={key}
            disabled={locked}
            aria-describedby={`${ids}-key-help`}
            onChange={(event) => setKey(event.target.value)}
          />
        </p>
        <p id={`${ids}-key-help`}>
          <FormattedMessage id="settings.ownAi.keyHelp" />
        </p>
        <p>
          <button type="submit" aria-disabled={busy || locked ? true : undefined}>
            <FormattedMessage id="settings.ownAi.save" />
          </button>{' '}
          {stored ? (
            <>
              <button
                type="button"
                aria-disabled={busy || locked ? true : undefined}
                onClick={() => void onTest()}
              >
                <FormattedMessage id="settings.ownAi.test" />
              </button>{' '}
              <button
                type="button"
                aria-disabled={busy ? true : undefined}
                onClick={() => {
                  if (busy) return;
                  setBusy(true);
                  void removeOwnAiKey(fetchImpl)
                    .then((result) => {
                      if ('error' in result) {
                        setNotice({ kind: 'error', error: result.error, provider });
                      } else {
                        setKey('');
                        show(result);
                        setNotice({ kind: 'removed' });
                      }
                    })
                    .finally(() => setBusy(false));
                }}
              >
                <FormattedMessage id="settings.ownAi.remove" />
              </button>
            </>
          ) : null}
        </p>
      </form>
    </section>
  );
}
