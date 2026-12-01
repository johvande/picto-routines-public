import { getMessages } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { OwnAiKeySection } from './OwnAiKeySection';
import {
  AI_SETTINGS_URL,
  fetchOwnAiSettings,
  parseOwnAiSettings,
  removeOwnAiKey,
  saveOwnAiKey,
  testOwnAiKey,
  type OwnAiSettings,
} from './own-ai-api';

// A parent's own AI key (ADR-0089): the section as rendered, and the API client.

const nl = getMessages('nl-BE');
const providers: OwnAiSettings['providers'] = [
  { id: 'anthropic', models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] },
  { id: 'xai', models: ['grok-4.7', 'grok-4.3'] },
  { id: 'gemini', models: ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-3.5-flash-lite'] },
];
const none: OwnAiSettings = { key: null, nonEuAllowed: false, active: false, providers };
const withKey: OwnAiSettings = {
  key: { provider: 'xai', model: 'grok-4.7', keyHint: 'wxyz', updatedAt: '2026-11-30T10:00:00Z' },
  nonEuAllowed: true,
  active: true,
  providers,
};

const render = (initial: OwnAiSettings, nonEuGranted: boolean) =>
  renderToStaticMarkup(
    <I18nProvider locale="nl-BE">
      <OwnAiKeySection initial={initial} nonEuGranted={nonEuGranted} />
    </I18nProvider>,
  );

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('OwnAiKeySection', () => {
  it('without the non-EU opt-in: says so, the app model is in use, fields are off', () => {
    const html = render(none, false);
    expect(html).toContain(nl['settings.ownAi.title']);
    expect(html).toContain(nl['settings.ownAi.intro']);
    expect(html).toContain(nl['settings.ownAi.inUseDefault']);
    expect(html).toContain(nl['settings.ownAi.needsOptIn'].replaceAll('"', '&quot;'));
    expect(html).toMatch(/<input[^>]*type="password"[^>]*disabled/);
    for (const name of ['Claude (Anthropic)', 'Grok (xAI)', 'Gemini (Google)']) {
      expect(html).toContain(name);
    }
  });

  it('with a key: shows provider, model and the last four characters only', () => {
    const html = render(withKey, true);
    expect(html).toContain('Grok (xAI)');
    expect(html).toContain('grok-4.7');
    expect(html).toContain('…<bdi>wxyz</bdi>');
    expect(html).toContain(nl['settings.ownAi.test']);
    expect(html).toContain(nl['settings.ownAi.remove']);
    expect(html).toMatch(/autoComplete="off"|autocomplete="off"/);
    expect(html).not.toContain('value="xai-');
  });

  it('a stored key with the opt-in off is shown as paused', () => {
    const html = render({ ...withKey, active: false, nonEuAllowed: false }, false);
    expect(html).toContain('staat uit');
  });
});

describe('own AI settings client', () => {
  it('parses the settings and refuses a malformed answer', () => {
    expect(parseOwnAiSettings(withKey)).toEqual(withKey);
    expect(() => parseOwnAiSettings({ ...withKey, key: { provider: 'openai' } })).toThrow();
  });

  it('sends the key once on save and reads only settings back', async () => {
    const fetchImpl = vi.fn(async () => json(200, withKey));
    const result = await saveOwnAiKey(
      { provider: 'xai', model: 'grok-4.7', key: 'xai-secret' },
      fetchImpl as unknown as typeof fetch,
    );
    expect(result).toEqual(withKey);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(AI_SETTINGS_URL);
    expect(init.method).toBe('PUT');
    expect(JSON.parse(String(init.body))).toEqual({
      provider: 'xai',
      model: 'grok-4.7',
      key: 'xai-secret',
    });
  });

  it('maps API errors to fixed codes', async () => {
    const answer = (status: number, body: unknown) =>
      (async () => json(status, body)) as unknown as typeof fetch;
    expect(
      await saveOwnAiKey(
        { provider: 'xai', model: 'grok-4.7' },
        answer(400, { error: 'key-required' }),
      ),
    ).toEqual({ error: 'key-required' });
    expect(
      await saveOwnAiKey(
        { provider: 'xai', model: 'grok-4.7' },
        answer(409, { error: 'non-eu-opt-in-required' }),
      ),
    ).toEqual({ error: 'opt-in' });
    expect(await removeOwnAiKey(answer(500, {}))).toEqual({ error: 'failed' });
    expect(await testOwnAiKey(answer(200, { ok: true }))).toEqual({ ok: true });
    expect(await testOwnAiKey(answer(200, { ok: false, reason: 'invalid-key' }))).toEqual({
      error: 'invalid-key',
    });
    expect(await testOwnAiKey(answer(200, { ok: false, reason: 'weird' }))).toEqual({
      error: 'failed',
    });
    expect(await fetchOwnAiSettings(answer(401, {}))).toBe('login-required');
  });
});
