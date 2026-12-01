import { getMessages } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import type { ExportState } from './export-flow';
import { ExportPanel } from './ExportPanel';

// Export PDF (S-25, criterion 1): the button, the "print at 100 percent" hint (PDF-05), and
// what happened, in Dutch.

const nl = getMessages('nl') as Record<string, string>;
const render = (state: ExportState, disabled = false) =>
  renderToStaticMarkup(
    <I18nProvider>
      <ExportPanel state={state} disabled={disabled} onExport={() => undefined} />
    </I18nProvider>,
  );
const escaped = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&#x27;');

describe('ExportPanel', () => {
  it('is a named region with the button described by the print at 100 percent hint', () => {
    const html = render({ status: 'idle' });
    expect(html).toContain('<section class="export-panel" aria-labelledby="export-title">');
    expect(html).toContain(`<h2 id="export-title">${nl['routines.export.title']}</h2>`);
    expect(html).toContain(`<p id="export-hint">${escaped(nl['routines.export.hint']!)}</p>`);
    expect(html).toContain('aria-describedby="export-hint"');
    expect(nl['routines.export.hint']).toContain('100 procent');
    expect(html).toContain(`>${nl['routines.export.button']}</button>`);
    expect(html).toContain('<p role="status" aria-live="polite"></p>');
    expect(html).toContain(`<a href="/saved">${escaped(nl['routines.export.savedLink']!)}</a>`);
    expect(html).toContain(`<a href="/guide">${escaped(nl['routines.export.guideLink']!)}</a>`);
  });

  it('says it is busy and keeps the button focusable but marked', () => {
    const html = render({ status: 'busy' });
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain(`${nl['routines.export.busy']}`);
  });

  it('marks the button while the routine is being saved', () => {
    expect(render({ status: 'idle' }, true)).toContain('aria-disabled="true"');
  });

  it('says the PDF is downloaded and kept on this device, or only downloaded', () => {
    expect(render({ status: 'done', savedOnDevice: true })).toContain(
      escaped(nl['routines.export.done']!),
    );
    expect(render({ status: 'done', savedOnDevice: false })).toContain(
      escaped(nl['routines.export.doneNotSaved']!),
    );
  });

  it('says a step without a picture blocks the PDF, not the preview', () => {
    const html = render({ status: 'error', error: 'refused', reason: 'unresolved-steps' });
    expect(html).toContain(
      `<p role="alert">${escaped(nl['routines.export.error.unresolvedSteps']!)}</p>`,
    );
    expect(html).not.toContain(escaped(nl['routines.preview.error.unresolvedSteps']!));
  });

  it('names the fix for a refusal, and the other errors', () => {
    expect(render({ status: 'error', error: 'refused', reason: 'paper-too-small' })).toContain(
      `<p role="alert">${escaped(nl['routines.preview.error.paperTooSmall']!)}</p>`,
    );
    expect(render({ status: 'error', error: 'timeout' })).toContain(
      escaped(nl['routines.export.error.timeout']!),
    );
    expect(render({ status: 'error', error: 'too-large' })).toContain(
      escaped(nl['routines.export.error.tooLarge']!),
    );
  });
});
