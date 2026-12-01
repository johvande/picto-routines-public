import { getMessages } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DocumentTitle } from './DocumentTitle';
import { I18nProvider } from './I18nProvider';
import { titleTag } from './test-support/titles';

const nl = getMessages('nl-BE');
const en = getMessages('en');

describe('DocumentTitle', () => {
  it('renders a localised <title> (React hoists it into the document head)', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <DocumentTitle id="documentTitle.children" />
      </I18nProvider>,
    );
    expect(html).toBe(titleTag(nl, 'documentTitle.children'));
    expect(html).toContain(nl['documentTitle.children']);
  });

  it('uses the page language', () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en-IE">
        <DocumentTitle id="documentTitle.login" />
      </I18nProvider>,
    );
    expect(html).toBe(titleTag(en, 'documentTitle.login'));
    expect(html).toContain(en['documentTitle.login']);
  });
});
