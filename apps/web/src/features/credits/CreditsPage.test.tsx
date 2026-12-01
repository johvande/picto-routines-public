import { getMessages } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { CreditsList, CreditsPage } from './CreditsPage';
import type { Credit } from './credits-api';

const nl = getMessages('nl-BE');

const sets: Credit[] = [
  {
    setId: 'credit-set',
    setVersion: '2.1.0',
    name: 'Credit test set',
    licence: 'CC-BY-4.0',
    attribution: 'Pictograms by the test author',
    sourceUrl: 'https://example.org/set',
  },
  {
    setId: 'other-set',
    setVersion: '1',
    name: 'Other set',
    licence: 'CC0-1.0',
    attribution: 'Other credit',
  },
];

const render = (node: React.ReactNode) => renderToStaticMarkup(<I18nProvider>{node}</I18nProvider>);

describe('CreditsList', () => {
  it('lists every set with name, version, licence, attribution and source link', () => {
    const html = render(<CreditsList state={{ status: 'loaded', sets }} />);
    expect(html).toContain('<h2>Credit test set</h2>');
    expect(html).toContain('Pictograms by the test author');
    expect(html).toContain('CC-BY-4.0');
    expect(html).toContain('2.1.0');
    expect(html).toContain('href="https://example.org/set"');
    expect(html).toContain('<h2>Other set</h2>');
    expect(html).toContain('Other credit');
    expect(html.match(/<a /g)).toHaveLength(1);
  });

  it('shows the empty, loading and error messages from the message file', () => {
    expect(render(<CreditsList state={{ status: 'loaded', sets: [] }} />)).toContain(
      nl['credits.empty'],
    );
    expect(render(<CreditsList state={{ status: 'loading' }} />)).toContain(nl['credits.loading']);
    const error = render(<CreditsList state={{ status: 'error' }} />);
    expect(error).toContain(nl['credits.error']);
    expect(error).toContain('role="alert"');
  });
});

describe('CreditsPage', () => {
  it('renders the title and starts in the loading state', () => {
    const html = render(<CreditsPage fetchImpl={() => new Promise(() => {})} />);
    expect(html).toContain(`<h1>${nl['credits.title']}</h1>`);
    expect(html).toContain(nl['credits.intro']);
    expect(html).toContain(nl['credits.loading']);
  });
});
