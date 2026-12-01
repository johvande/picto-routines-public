import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { PreviewPanel } from './PreviewPanel';
import type { PreviewState } from './preview-state';
import type { Preview } from './routines-api';

// Print preview (S-24, criterion 2): the rasterised pages of the real PDF, in Dutch.

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const preview = (over: Partial<Preview> = {}): Preview => ({
  version: 2,
  pageCount: 2,
  pages: [PNG, PNG],
  warnings: [],
  ...over,
});

const render = (state: PreviewState) =>
  renderToStaticMarkup(
    <I18nProvider>
      <PreviewPanel state={state} />
    </I18nProvider>,
  );

describe('PreviewPanel', () => {
  it('is a named region with an always-present status line', () => {
    const html = render({ status: 'idle' });
    expect(html).toContain('<section class="preview-panel" aria-labelledby="preview-title">');
    expect(html).toContain('<h2 id="preview-title">Afdrukvoorbeeld</h2>');
    expect(html).toContain('<p role="status" aria-live="polite"></p>');
  });

  it('shows every page as an image named by its number', () => {
    const html = render({ status: 'ready', preview: preview() });
    expect(html).toContain(`<img src="${PNG}" alt="Pagina 1 van 2"`);
    expect(html).toContain(`<img src="${PNG}" alt="Pagina 2 van 2"`);
    expect(html).not.toContain('aria-busy');
  });

  it('says when only the first pages are shown', () => {
    const html = render({ status: 'ready', preview: preview({ pageCount: 14 }) });
    expect(html).toContain('alt="Pagina 1 van 14"');
    expect(html).toContain('De eerste 2 van 14 pagina&#x27;s.');
  });

  it('names the warnings without any label text', () => {
    const html = render({
      status: 'ready',
      preview: preview({
        warnings: [
          { code: 'label-truncated', stepId: 's1' },
          { code: 'label-truncated', stepId: 's3' },
          { code: 'photo-in-colour', stepId: 's2' },
        ],
      }),
    });
    expect(html).toContain('2 namen zijn te lang en worden afgeknipt op de kaarten.');
    expect(html).toContain('Foto&#x27;s worden in kleur afgedrukt.');
  });

  it('says it is updating, and marks the older pages as busy while a new version loads', () => {
    const empty = render({ status: 'loading', version: 2 });
    expect(empty).toContain(
      '<p role="status" aria-live="polite">Het voorbeeld wordt bijgewerkt...</p>',
    );
    const older = render({ status: 'loading', version: 3, last: preview() });
    expect(older).toContain('class="preview-pages preview-stale" aria-busy="true"');
    expect(older).toContain('alt="Pagina 1 van 2"');
  });

  it.each([
    ['unresolved-steps', 'Kies een prent voor elke stap om het voorbeeld te zien.'],
    ['paper-too-small', 'De kaarten passen niet op dit papier.'],
    ['cards-per-page', 'Zoveel kaartjes passen niet op dit papier.'],
    ['bw-not-allowed', 'Deze prenten kunnen niet in zwart-wit. Kies kleur.'],
  ] as const)('names the fix for a %s refusal, without pages', (reason, text) => {
    const html = render({ status: 'error', version: 2, error: 'refused', reason });
    expect(html).toContain(`<p role="alert">${text}`);
    expect(html).not.toContain('<img');
  });

  it.each([
    ['unavailable', 'Het voorbeeld is nu niet beschikbaar.'],
    // No retry button: a new request comes with the next change or a reload, so say that.
    [
      'failed',
      'Het voorbeeld kon niet gemaakt worden. Laad de pagina opnieuw of maak een wijziging.',
    ],
    ['stale', 'De routine is in een ander venster veranderd. Laad de pagina opnieuw.'],
  ] as const)('shows the %s failure as an alert', (error, text) => {
    expect(render({ status: 'error', version: 2, error })).toContain(`<p role="alert">${text}</p>`);
  });
});
