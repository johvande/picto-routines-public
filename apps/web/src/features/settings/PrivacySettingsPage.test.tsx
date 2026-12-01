import { OPT_IN_WORDING_VERSIONS, getMessages } from '@picto/i18n';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { titleTag } from '../../test-support/titles';
import {
  PrivacySettingsView,
  saveOptInChange,
  stateAfterChange,
  type PrivacySettingsState,
} from './PrivacySettingsPage';
import type { PrivacySettings } from './privacy-api';

const nl = getMessages('nl-BE');
const en = getMessages('en-GB');

const settings: PrivacySettings = {
  optIns: {
    'non-eu-providers': {
      granted: false,
      outdatedGrant: false,
      wordingVersion: OPT_IN_WORDING_VERSIONS['non-eu-providers'],
      changedAt: null,
      revision: 0,
    },
    'model-improvement': {
      granted: true,
      outdatedGrant: false,
      wordingVersion: OPT_IN_WORDING_VERSIONS['model-improvement'],
      changedAt: '2026-11-02T08:00:00.000Z',
      revision: 4,
    },
  },
  providers: [
    { id: 'self-hosted', region: 'eu', enabled: true },
    { id: 'gemini', region: 'non-eu', enabled: false },
    { id: 'acme-llm', region: 'non-eu', enabled: true },
  ],
};

const render = (state: PrivacySettingsState, locale = 'nl-BE') =>
  renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <PrivacySettingsView state={state} onChange={() => {}} />
    </I18nProvider>,
  );

const ready: PrivacySettingsState = { status: 'ready', settings };

describe('PrivacySettingsView (S-21)', () => {
  it('shows the two opt-ins as separate sections with their own wording', () => {
    const html = render(ready);
    expect(html).toContain(nl['settings.optIn.nonEu.title']);
    expect(html).toContain(nl['settings.optIn.nonEu.body']);
    expect(html).toContain(nl['settings.optIn.improve.title']);
    expect(html).toContain(nl['settings.optIn.improve.body']);
    expect(html.match(/<section/g)).toHaveLength(2);
  });

  it('shows the draft notice that the wording awaits legal review', () => {
    expect(render(ready)).toContain(nl['settings.privacy.draftNotice']);
  });

  it('offers to switch on what is off and to switch off what is on', () => {
    const html = render(ready);
    expect(html).toContain(`>${nl['settings.optIn.nonEu.grant']}</button>`);
    expect(html).toContain(`>${nl['settings.optIn.improve.revoke']}</button>`);
    expect(html).not.toContain(nl['settings.optIn.nonEu.revoke']);
    expect(html).not.toContain(nl['settings.optIn.improve.grant']);
  });

  it('names the setting in each status text', () => {
    const html = render(ready);
    expect(html).toContain(
      (nl['settings.privacy.statusOff'] ?? '').replace(
        '{setting}',
        nl['settings.optIn.nonEu.title'] ?? '',
      ),
    );
    const on = nl['settings.privacy.statusOn'] ?? '';
    expect(on).toContain('{setting}');
    expect(html).toContain(
      on
        .slice(0, on.indexOf('{changedAt}'))
        .replace('{setting}', nl['settings.optIn.improve.title'] ?? ''),
    );
  });

  it('lists every provider from the API with its name and region', () => {
    const html = render(ready, 'en-GB');
    expect(html).toContain(
      `${en['settings.provider.selfHosted']}: ${en['settings.providers.regionEu']}, ${en['settings.providers.inUse']}`,
    );
    expect(html).toContain(
      `${en['settings.provider.gemini']}: ${en['settings.providers.regionNonEu']}, ${en['settings.providers.notInUse']}`,
    );
    // Not hard-coded: a provider the web app has no name for still shows, by its ID.
    expect(html).toContain('<bdi>acme-llm</bdi>');
    // And a provider the API does not list does not show.
    expect(html).not.toContain(en['settings.provider.openai']);
  });

  it('explains why an opt-in is off when the wording changed after the parent agreed', () => {
    const outdated: PrivacySettings = {
      ...settings,
      optIns: {
        ...settings.optIns,
        'non-eu-providers': { ...settings.optIns['non-eu-providers'], outdatedGrant: true },
      },
    };
    const html = render({ status: 'ready', settings: outdated });
    expect(html).toContain(nl['settings.privacy.outdatedGrant']);
    expect(render(ready)).not.toContain(nl['settings.privacy.outdatedGrant']);
  });

  it('says so when the router config lists no provider', () => {
    const html = render({ status: 'ready', settings: { ...settings, providers: [] } });
    expect(html).toContain(nl['settings.providers.empty']);
  });

  it.each([
    ['failed', 'settings.privacy.errorSave'],
    ['outdated', 'settings.privacy.outdated'],
    ['conflict', 'settings.privacy.conflict'],
  ] as const)('shows the %s error as a focusable alert', (error, id) => {
    expect(render({ ...ready, error } as PrivacySettingsState)).toContain(
      `<p role="alert" tabindex="-1">${nl[id]}</p>`,
    );
  });

  it('keeps both buttons focusable while a change is being saved', () => {
    const html = render({ ...ready, busy: 'non-eu-providers' });
    const buttons = html.match(/<button[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(2);
    for (const b of buttons) {
      expect(b).not.toMatch(/\sdisabled/);
      expect(b).toContain('aria-disabled="true"');
    }
    // Busy is announced on the button whose change is being saved.
    expect(buttons[0]).toContain('aria-busy="true"');
    expect(buttons[1]).not.toContain('aria-busy="true"');
  });

  it('marks no button disabled or busy when idle', () => {
    expect(render(ready)).not.toMatch(/aria-disabled="true"|aria-busy="true"|disabled=""/);
  });

  it.each([
    [{ status: 'loading' }, 'settings.privacy.loading'],
    [{ status: 'login-required' }, 'settings.privacy.loginRequired'],
    [{ status: 'error' }, 'settings.privacy.error'],
  ] as const)('shows %j', (state, id) => {
    expect(render(state)).toContain(nl[id]);
  });

  it('has a localised tab title', () => {
    expect(render(ready)).toContain(titleTag(nl, 'documentTitle.privacySettings'));
  });
});

// This page's own components, which use no hooks and can be called outside a render.
// Others (react-intl, the title) need React context and hold no buttons or alerts.
const EXPANDED = new Set(['OptInSection', 'ProviderList', 'ProviderItem', 'BackLink']);

/** Host elements of `type` in a rendered tree, expanding this page's own components. */
function findAll(node: ReactNode, type: string): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return (node as ReactNode[]).flatMap((n) => findAll(n, type));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  if (typeof node.type === 'function') {
    if (!EXPANDED.has(node.type.name)) return [];
    return findAll((node.type as (p: unknown) => ReactNode)(node.props), type);
  }
  const own = node.type === type ? [node] : [];
  return [...own, ...findAll(node.props['children'] as ReactNode, type)];
}

describe('PrivacySettingsView: interaction', () => {
  it('ignores clicks while a change is being saved', () => {
    const onChange = vi.fn();
    const tree = PrivacySettingsView({ state: { ...ready, busy: 'model-improvement' }, onChange });
    const buttons = findAll(tree, 'button');
    expect(buttons).toHaveLength(2);
    for (const button of buttons) (button.props['onClick'] as () => void)();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('passes a click on when idle', () => {
    const onChange = vi.fn();
    const tree = PrivacySettingsView({ state: ready, onChange });
    (findAll(tree, 'button')[0]?.props['onClick'] as () => void)();
    expect(onChange).toHaveBeenCalledWith('non-eu-providers', true);
  });

  it('moves focus to the alert when a change failed', () => {
    const tree = PrivacySettingsView({ state: { ...ready, error: 'failed' }, onChange: () => {} });
    const alert = findAll(tree, 'p').find((p) => p.props['role'] === 'alert');
    expect(alert?.props['tabIndex']).toBe(-1);
    const focus = vi.fn();
    (alert?.props['ref'] as (el: { focus: () => void } | null) => void)({ focus });
    expect(focus).toHaveBeenCalledTimes(1);
  });
});

describe('saveOptInChange', () => {
  const fresh: PrivacySettings = {
    ...settings,
    optIns: {
      ...settings.optIns,
      'non-eu-providers': {
        ...settings.optIns['non-eu-providers'],
        granted: true,
        changedAt: '2026-11-03T08:00:00.000Z',
        revision: 9,
      },
    },
  };

  it('sends the revision it showed, and on a conflict reloads and says the setting changed elsewhere', async () => {
    const calls: { method: string; body: unknown }[] = [];
    const fetchImpl = ((_url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const [status, body] =
        method === 'PUT'
          ? [409, { error: 'opt-in-revision-conflict', optIn: fresh.optIns['non-eu-providers'] }]
          : [200, fresh];
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    }) as typeof fetch;
    const next = await saveOptInChange(settings, 'non-eu-providers', true, 'nl', fetchImpl);
    expect(calls.map((c) => c.method)).toEqual(['PUT', 'GET']);
    expect(calls[0]?.body).toMatchObject({ granted: true, revision: 0 });
    expect(next).toEqual({ status: 'ready', settings: fresh, error: 'conflict' });
  });

  it('shows the load error when the reload after a conflict fails', async () => {
    const fetchImpl = ((_url: string, init?: RequestInit) =>
      Promise.resolve(
        init?.method === 'PUT'
          ? new Response(JSON.stringify({ error: 'opt-in-revision-conflict' }), { status: 409 })
          : new Response(null, { status: 500 }),
      )) as typeof fetch;
    expect(await saveOptInChange(settings, 'non-eu-providers', true, 'nl', fetchImpl)).toEqual({
      status: 'error',
    });
  });
});

describe('stateAfterChange', () => {
  it('updates only the changed opt-in when the API saved it', () => {
    const saved = {
      granted: true,
      outdatedGrant: false,
      wordingVersion: 'x',
      changedAt: '2026-11-03T08:00:00.000Z',
      revision: 5,
    };
    const next = stateAfterChange(settings, 'non-eu-providers', { optIn: saved });
    expect(next).toEqual({
      status: 'ready',
      settings: { ...settings, optIns: { ...settings.optIns, 'non-eu-providers': saved } },
    });
  });

  it.each(['failed', 'outdated'] as const)('keeps the old state and shows %s', (result) => {
    expect(stateAfterChange(settings, 'model-improvement', result)).toEqual({
      status: 'ready',
      settings,
      error: result,
    });
  });

  it('asks for a login again when the session ended', () => {
    expect(stateAfterChange(settings, 'model-improvement', 'login-required')).toEqual({
      status: 'login-required',
    });
  });
});
