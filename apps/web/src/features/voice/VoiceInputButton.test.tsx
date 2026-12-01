import { getMessages, localeRegistry, parseLocaleRegistry, type LocaleRegistry } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { VoiceInputButton } from './VoiceInputButton';
import { voiceInputAvailable } from './voice';

const entry = (language: string, defaultLocale: string, voice: boolean) => ({
  language,
  defaultLocale,
  name: language,
  script: 'Latn',
  status: 'enabled',
  text: true,
  voice,
  uiReviewed: false,
});
const registry: LocaleRegistry = parseLocaleRegistry({
  locales: [entry('nl', 'nl-BE', true), entry('fr', 'fr-BE', false)],
});

const render = (node: React.ReactNode) => renderToStaticMarkup(<I18nProvider>{node}</I18nProvider>);

describe('voiceInputAvailable (STT-01, QA-03)', () => {
  it('is on only for locales with voice: true', () => {
    expect(voiceInputAvailable('nl-BE', registry)).toBe(true);
    expect(voiceInputAvailable('nl', registry)).toBe(true);
    expect(voiceInputAvailable('fr-BE', registry)).toBe(false);
  });

  it('is off for unknown, empty and invalid locales', () => {
    expect(voiceInputAvailable('de-DE', registry)).toBe(false);
    expect(voiceInputAvailable('', registry)).toBe(false);
    expect(voiceInputAvailable('not a locale', registry)).toBe(false);
  });

  it('follows the real registry, where no language has voice until its STT eval passes', () => {
    for (const locale of localeRegistry.locales) {
      expect(voiceInputAvailable(locale.defaultLocale)).toBe(locale.voice);
    }
  });
});

describe('VoiceInputButton', () => {
  it('renders nothing for a locale without voice input', () => {
    expect(
      render(<VoiceInputButton locale="fr-BE" registry={registry} onRecord={() => {}} />),
    ).toBe('');
  });

  it('renders a button with the message for a locale with voice input', () => {
    const html = render(
      <VoiceInputButton locale="nl-BE" registry={registry} onRecord={() => {}} />,
    );
    expect(html).toBe(`<button type="button">${getMessages('nl-BE')['voice.record']}</button>`);
  });
});
