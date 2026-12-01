import { createTranslator, getMessages } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import {
  DPA_URL,
  INACTIVITY_MONTHS,
  INACTIVITY_WARNING_DAYS,
  PrivacyNoticePage,
} from './PrivacyNoticePage';

const render = () =>
  renderToStaticMarkup(
    <I18nProvider>
      <MemoryRouter>
        <PrivacyNoticePage />
      </MemoryRouter>
    </I18nProvider>,
  );

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, ' ');

describe('PrivacyNoticePage (SEC-5)', () => {
  const html = render();
  const nl = getMessages('nl-BE');

  it('shows every section in Dutch, with the draft notice first', () => {
    expect(html).toContain(`<h1>${nl['privacyNotice.title']}</h1>`);
    for (const id of [
      'privacyNotice.stored.title',
      'privacyNotice.notStored.title',
      'privacyNotice.where.title',
      'privacyNotice.howLong.title',
      'privacyNotice.rights.title',
    ] as const) {
      expect(text(html)).toContain(nl[id]);
    }
    expect(text(html).indexOf(nl['privacyNotice.draft'])).toBeLessThan(
      text(html).indexOf(nl['privacyNotice.intro']),
    );
  });

  it('names the inactivity periods of the purge', () => {
    const t = createTranslator('nl-BE');
    expect(text(html)).toContain(
      t.t('privacyNotice.howLong.inactive', {
        months: INACTIVITY_MONTHS,
        days: INACTIVITY_WARNING_DAYS,
      }),
    );
    expect(text(html)).toContain('12 maanden');
    expect(text(html)).toContain('30 dagen');
  });

  it('links to the account page, the privacy settings and the data protection authority', () => {
    expect(html).toContain('href="/settings/account"');
    expect(html).toContain('href="/settings/privacy"');
    expect(html).toContain(`href="${DPA_URL}" rel="noopener noreferrer"`);
  });

  it('makes no therapy or medical claims beyond saying it is none', () => {
    for (const locale of ['nl-BE', 'en']) {
      const messages = getMessages(locale);
      const all = Object.entries(messages)
        .filter(([id]) => id.startsWith('privacyNotice.') && id !== 'privacyNotice.intro')
        .map(([, value]) => value)
        .join('\n');
      expect(all).not.toMatch(/therap|behandel|treatment|medisch|medical|autis/i);
    }
  });
});
