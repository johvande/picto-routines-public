import { CHILD_CONSENT_WORDING_VERSION } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import type { Child } from './children-api';
import { ConsentBlock } from './ConsentBlock';

const lukas: Child = {
  id: 'c-lukas',
  nickname: 'Lukas',
  ageBand: null,
  consent: { given: false, wordingVersion: CHILD_CONSENT_WORDING_VERSION },
};

const render = (busy?: boolean) =>
  renderToStaticMarkup(
    <I18nProvider>
      <ConsentBlock child={lukas} busy={busy} onConsent={() => undefined} />
    </I18nProvider>,
  );

describe('ConsentBlock', () => {
  it('keeps the submit focusable while the consent is stored (aria-disabled)', () => {
    expect(render(true)).toMatch(/<button type="submit" aria-disabled="true">/);
  });

  it('renders a plain submit otherwise, as on the child start page', () => {
    expect(render()).toContain('<button type="submit">');
  });
});
