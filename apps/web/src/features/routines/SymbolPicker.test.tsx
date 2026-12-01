// The visual symbol picker (S-23 criterion 1, A11Y-02): category buttons to browse without
// typing, a search box, and result buttons with picture and name. The view is a plain
// function, so its element tree is read here; the e2e test drives the real dialog.
import { getMessages } from '@picto/i18n';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FormattedMessage } from 'react-intl';
import { describe, expect, it, vi } from 'vitest';
import { Button } from '@/components/ui/button';
import { I18nProvider } from '../../I18nProvider';
import type { PickerData } from './routines-api';
import { SymbolPickerView, type PickerViewProps } from './SymbolPicker';

const nl = getMessages('nl-BE');

const data: PickerData = {
  categories: [
    { id: 'daily', count: 2 },
    { id: 'hygiene', count: 1 },
    { id: 'unknown-kind', count: 4 },
    { id: 'transition', count: 4 },
  ],
  results: [
    {
      conceptId: 'daily.rest',
      category: 'daily',
      symbol: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'rest' },
      name: 'Rusten',
      imageUrl: 'https://symbols.example/rest.svg',
    },
    {
      conceptId: 'daily.wait',
      category: 'daily',
      symbol: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'wait' },
      name: 'Wachten',
      imageUrl: null,
    },
  ],
};

const props = (over: Partial<PickerViewProps> = {}): PickerViewProps => ({
  title: <FormattedMessage id="routines.picker.titleAdd" />,
  data,
  status: 'ready',
  category: 'daily',
  query: '',
  onCategory: () => {},
  onSearch: () => {},
  onChoose: () => {},
  onClose: () => {},
  ...over,
});

const raw = (p: PickerViewProps) =>
  renderToStaticMarkup(<I18nProvider>{SymbolPickerView(p)}</I18nProvider>);
/** The markup without its look (class and kit attributes), so the tests read the structure. */
const html = (p: PickerViewProps) => raw(p).replace(/ (?:class|data-slot)="[^"]*"/g, '');

function findAll(node: ReactNode, type: string): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return (node as ReactNode[]).flatMap((n) => findAll(n, type));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  // A kit Button renders a <button>, so it counts as one.
  const own = node.type === type || (type === 'button' && node.type === Button) ? [node] : [];
  return [...own, ...findAll(node.props['children'] as ReactNode, type)];
}

describe('SymbolPickerView', () => {
  it('is a labelled dialog with a close button', () => {
    const out = html(props());
    expect(out).toMatch(/<dialog[^>]*aria-labelledby="symbol-picker-title"/);
    expect(out).toContain(`<h2 id="symbol-picker-title">${nl['routines.picker.titleAdd']}</h2>`);
    expect(out).toContain(`>${nl['routines.picker.close']}</button>`);
  });

  it('browses by category without typing: named buttons with counts, the chosen one pressed', () => {
    const out = html(props());
    // The count keeps its class: the page styles it.
    expect(raw(props())).toMatch(/<span class="count[ "]/);
    expect(out).toContain(
      `<h3 id="symbol-picker-categories">${nl['routines.picker.categories']}</h3>`,
    );
    expect(out).toMatch(
      new RegExp(
        `aria-pressed="true"[^>]*>${nl['routines.category.daily']} <span>\\(2 prenten\\)</span>`,
      ),
    );
    expect(out).toContain(`${nl['routines.category.hygiene']} <span>(1 prent)</span>`);
    // A category without a message shows its ID, never nothing.
    expect(out).toContain('unknown-kind <span>(4 prenten)</span>');
    // Transition cards (all done, stop, 5 more minutes, change) have their own name.
    expect(out).toContain(`${nl['routines.category.transition']} <span>(4 prenten)</span>`);
    const onCategory = vi.fn();
    const buttons = findAll(SymbolPickerView(props({ onCategory })), 'button').filter(
      (b) => b.props['aria-pressed'] !== undefined,
    );
    (buttons[1]?.props['onClick'] as () => void)();
    expect(onCategory).toHaveBeenCalledWith('hygiene');
  });

  it('turns the pressed category off when it is pressed again', () => {
    const onCategory = vi.fn();
    const pressed = findAll(SymbolPickerView(props({ onCategory })), 'button').find(
      (b) => b.props['aria-pressed'] === true,
    );
    (pressed?.props['onClick'] as () => void)();
    expect(onCategory).toHaveBeenCalledWith('');
  });

  it('searches with a labelled search box', () => {
    const out = html(props());
    expect(out).toContain(
      `<label for="symbol-picker-search">${nl['routines.picker.search']}</label>`,
    );
    expect(out).toMatch(
      /<input[^>]*type="search"[^>]*id="symbol-picker-search"[^>]*maxLength="80"/,
    );
    const onSearch = vi.fn();
    const [form] = findAll(SymbolPickerView(props({ onSearch })), 'form');
    (form?.props['onSubmit'] as (e: unknown) => void)({
      preventDefault: () => {},
      currentTarget: { elements: { namedItem: () => ({ value: ' rust ' }) } },
    });
    expect(onSearch).toHaveBeenCalledWith('rust');
  });

  it('shows each result as a button with its picture as decoration and its name', () => {
    const out = html(props());
    expect(out).toContain('<img src="https://symbols.example/rest.svg" alt=""');
    expect(out).toContain('<span>Rusten</span>');
    expect(out).toContain('<span>Wachten</span>');
    const onChoose = vi.fn();
    const results = findAll(SymbolPickerView(props({ onChoose })), 'ul')[0];
    const [first] = findAll(results, 'button');
    (first?.props['onClick'] as () => void)();
    expect(onChoose).toHaveBeenCalledWith(data.results[0]);
  });

  it('says when nothing was found, while loading, and when loading failed', () => {
    const empty = { ...data, results: [] };
    expect(html(props({ data: empty }))).toContain(
      `<p role="status">${nl['routines.picker.noResults']}</p>`,
    );
    expect(html(props({ data: empty, category: '', query: '' }))).toContain(
      nl['routines.picker.hint'],
    );
    expect(html(props({ status: 'loading' }))).toContain(
      `<p role="status">${nl['routines.picker.loading']}</p>`,
    );
    expect(html(props({ status: 'failed' }))).toContain(
      `<p role="alert">${nl['routines.picker.failed']}</p>`,
    );
  });
});
