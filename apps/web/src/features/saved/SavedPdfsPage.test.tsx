import { getMessages } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { SavedPdfsView, type SavedListState } from './SavedPdfsPage';

// Saved PDFs on this device (S-25, OFF-01): the list works without any API call, so it opens
// offline; each PDF opens in the browser's viewer (to print) or downloads again.

const nl = getMessages('nl') as Record<string, string>;
const ID = '00000000-0000-4000-8000-000000000001';
const entry = {
  id: ID,
  title: 'Ochtend',
  version: 2,
  pageCount: 3,
  savedAt: '2026-11-01T08:00:00.000Z',
};
const render = (state: SavedListState) =>
  renderToStaticMarkup(
    <I18nProvider>
      <SavedPdfsView state={state} onRemove={() => undefined} />
    </I18nProvider>,
  );
const escaped = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&#x27;');

describe('SavedPdfsView', () => {
  it('lists each PDF with open, download again and remove, and the print hint', () => {
    const html = render({ status: 'ready', entries: [entry] });
    expect(html).toContain(`<h1>${escaped(nl['saved.title']!)}</h1>`);
    expect(html).toContain(escaped(nl['routines.export.hint']!));
    // S25-10: the device keeps the newest 50 and says so.
    expect(html).toContain(escaped(nl['saved.limit']!.replace('{max}', '50')));
    expect(html).toContain(escaped(nl['saved.serverCopies']!));
    expect(html).toContain(`href="/children">${nl['nav.children']}</a>`);
    expect(html).toContain('<bdi>Ochtend</bdi>, versie 2, 3 pagina&#x27;s');
    expect(html).toContain(
      `<a href="/saved-pdfs/${ID}.pdf" target="_blank" rel="noopener" aria-describedby="saved-${ID}">${nl['saved.open']}</a>`,
    );
    expect(html).toContain(`<a href="/saved-pdfs/${ID}.pdf" download="Ochtend.pdf"`);
    expect(html).toContain(`>${nl['saved.remove']}</button>`);
  });

  it('names a routine without a title', () => {
    expect(render({ status: 'ready', entries: [{ ...entry, title: '' }] })).toContain(
      `<bdi>${nl['saved.untitled']}</bdi>`,
    );
  });

  it('says when there are none, when it loads and when the browser cannot keep PDFs', () => {
    expect(render({ status: 'ready', entries: [] })).toContain(escaped(nl['saved.empty']!));
    expect(render({ status: 'loading' })).toContain(escaped(nl['saved.loading']!));
    expect(render({ status: 'unsupported' })).toContain(escaped(nl['saved.unsupported']!));
  });

  it('removes by ID', () => {
    const onRemove = vi.fn();
    const tree = SavedPdfsView({ state: { status: 'ready', entries: [entry] }, onRemove });
    const html = renderToStaticMarkup(<I18nProvider>{tree}</I18nProvider>);
    expect(html).toContain('type="button"');
    // The button's handler is checked through the element tree.
    const find = (node: unknown): unknown[] => {
      if (!node || typeof node !== 'object') return [];
      if (Array.isArray(node)) return node.flatMap(find);
      const el = node as { type?: unknown; props?: { children?: unknown; onClick?: () => void } };
      return [...(el.type === 'button' ? [el] : []), ...find(el.props?.children)];
    };
    const [button] = find(tree) as { props: { onClick: () => void } }[];
    button?.props.onClick();
    expect(onRemove).toHaveBeenCalledWith(ID);
  });
});
