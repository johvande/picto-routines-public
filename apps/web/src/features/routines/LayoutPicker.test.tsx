import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { LayoutPicker, type LayoutPickerProps } from './LayoutPicker';
import type { LayoutChoice } from './routines-api';

// Layout and paper picker (S-24): native radios, a select, checkboxes and number fields, read
// from the element tree like the step list tests (no DOM).

const strip: LayoutChoice = {
  template: 'vertical-strip',
  paper: { size: 'A4', orientation: 'portrait' },
  options: {},
};

type El = ReactElement<Record<string, unknown>>;

function findAll(node: ReactNode, type: string): El[] {
  if (Array.isArray(node)) return (node as ReactNode[]).flatMap((n) => findAll(n, type));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const own = node.type === type ? [node] : [];
  return [...own, ...findAll(node.props['children'] as ReactNode, type)];
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return (node as ReactNode[]).map(textOf).join('');
  if (!isValidElement<Record<string, unknown>>(node)) return '';
  const id = node.props['id'];
  if (typeof node.type !== 'string' && typeof id === 'string') return `{${id}}`;
  return textOf(node.props['children'] as ReactNode);
}

function picker(over: Partial<LayoutPickerProps> = {}) {
  const onChange = vi.fn<(layout: LayoutChoice) => void>();
  const props: LayoutPickerProps = { layout: strip, locale: 'nl-BE', onChange, ...over };
  return { tree: LayoutPicker(props), onChange };
}

const input = (tree: ReactNode, id: string) => {
  const found = findAll(tree, 'input').find((e) => e.props['id'] === id);
  if (!found) throw new Error(`no input ${id}`);
  return found;
};
const select = (tree: ReactNode, id: string) => {
  const found = findAll(tree, 'select').find((e) => e.props['id'] === id);
  if (!found) throw new Error(`no select ${id}`);
  return found;
};
const change = (el: El, value?: string) =>
  (el.props['onChange'] as (e: unknown) => void)({ currentTarget: { value } });
/** Rendered in Dutch, the source language. */
const markup = (over: Partial<LayoutPickerProps> = {}) =>
  renderToStaticMarkup(
    <I18nProvider>
      <LayoutPicker layout={strip} locale="nl-BE" onChange={() => {}} {...over} />
    </I18nProvider>,
  );
const hasInput = (tree: ReactNode, id: string) =>
  findAll(tree, 'input').some((e) => e.props['id'] === id);

describe('LayoutPicker: template (criterion 1)', () => {
  it('offers the 4 templates as one radio group with the stored one checked', () => {
    const { tree } = picker();
    const radios = findAll(tree, 'input').filter((e) => e.props['name'] === 'layout-template');
    expect(radios.map((r) => r.props['value'])).toEqual([
      'vertical-strip',
      'horizontal-row',
      'cut-out-cards',
      'now-next',
    ]);
    expect(radios.map((r) => r.props['checked'])).toEqual([true, false, false, false]);
    expect(textOf(findAll(tree, 'legend'))).toContain('{routines.layout.templates}');
  });

  it('sends the whole layout with the new template', () => {
    const { tree, onChange } = picker();
    change(input(tree, 'layout-template-now-next'));
    expect(onChange).toHaveBeenCalledWith({ ...strip, template: 'now-next' });
  });

  it('drops cards per page when leaving the cut-out cards', () => {
    const cards: LayoutChoice = {
      ...strip,
      template: 'cut-out-cards',
      options: { cardsPerPage: 6, cutLines: false },
    };
    const { tree, onChange } = picker({ layout: cards });
    change(input(tree, 'layout-template-vertical-strip'));
    expect(onChange).toHaveBeenCalledWith({ ...strip, options: { cutLines: false } });
  });
});

describe('LayoutPicker: paper and orientation (criteria 1 and 3)', () => {
  it('offers A4, Letter, A5 and a custom size, and marks the locale default', () => {
    expect(select(picker().tree, 'layout-paper').props['value']).toBe('A4');
    expect(markup()).toContain(
      '<option value="A4" selected="">A4 (standaard)</option><option value="Letter">Letter</option>' +
        '<option value="A5">A5</option><option value="custom">Eigen formaat</option>',
    );
  });

  it('marks Letter as the default for en-US', () => {
    const html = markup({ locale: 'en-US' });
    expect(html).toContain('<option value="A4" selected="">A4</option>');
    expect(html).toContain('<option value="Letter">Letter (standaard)</option>');
  });

  it('keeps the orientation when another preset is chosen', () => {
    const landscape: LayoutChoice = { ...strip, paper: { size: 'A4', orientation: 'landscape' } };
    const { tree, onChange } = picker({ layout: landscape });
    change(select(tree, 'layout-paper'), 'Letter');
    expect(onChange).toHaveBeenCalledWith({
      ...strip,
      paper: { size: 'Letter', orientation: 'landscape' },
    });
  });

  it('turns the page with the orientation radios', () => {
    const { tree, onChange } = picker();
    expect(input(tree, 'layout-orientation-portrait').props['checked']).toBe(true);
    change(input(tree, 'layout-orientation-landscape'));
    expect(onChange).toHaveBeenCalledWith({
      ...strip,
      paper: { size: 'A4', orientation: 'landscape' },
    });
  });

  it('starts a custom size from the current paper as it lies', () => {
    const landscape: LayoutChoice = { ...strip, paper: { size: 'A4', orientation: 'landscape' } };
    const { tree, onChange } = picker({ layout: landscape });
    change(select(tree, 'layout-paper'), 'custom');
    expect(onChange).toHaveBeenCalledWith({
      ...strip,
      paper: { size: 'custom', widthMm: 297, heightMm: 210 },
    });
  });

  it('shows width and height in mm for a custom size, without orientation radios', () => {
    const custom: LayoutChoice = {
      ...strip,
      paper: { size: 'custom', widthMm: 100, heightMm: 150 },
    };
    const { tree } = picker({ layout: custom });
    expect(input(tree, 'layout-width').props).toMatchObject({
      type: 'number',
      min: 50,
      max: 1000,
      defaultValue: 100,
      required: true,
    });
    expect(input(tree, 'layout-height').props['defaultValue']).toBe(150);
    expect(hasInput(tree, 'layout-orientation-portrait')).toBe(false);
    expect(hasInput(picker().tree, 'layout-width')).toBe(false);
  });

  const submitSize = (tree: ReactNode, width: string, height: string) => {
    const form = findAll(tree, 'form')[0];
    const values: Record<string, string> = { width, height };
    (form?.props['onSubmit'] as (e: unknown) => void)({
      preventDefault: () => {},
      currentTarget: { elements: { namedItem: (n: string) => ({ value: values[n] }) } },
    });
  };

  it('saves a typed custom size from 50 to 1000 mm and ignores anything else', () => {
    const custom: LayoutChoice = {
      ...strip,
      paper: { size: 'custom', widthMm: 100, heightMm: 150 },
    };
    const { tree, onChange } = picker({ layout: custom });
    // A number field's value always uses a dot, whatever the locale shows.
    submitSize(tree, '120.5', '180');
    expect(onChange).toHaveBeenLastCalledWith({
      ...strip,
      paper: { size: 'custom', widthMm: 120.5, heightMm: 180 },
    });
    onChange.mockClear();
    for (const [w, h] of [
      ['49', '100'],
      ['100', '1001'],
      ['', '100'],
      ['abc', '100'],
    ]) {
      submitSize(tree, w!, h!);
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it('goes back to a preset with the orientation of the custom size', () => {
    const custom: LayoutChoice = {
      ...strip,
      paper: { size: 'custom', widthMm: 300, heightMm: 200 },
    };
    const { tree, onChange } = picker({ layout: custom });
    change(select(tree, 'layout-paper'), 'A5');
    expect(onChange).toHaveBeenCalledWith({
      ...strip,
      paper: { size: 'A5', orientation: 'landscape' },
    });
  });

  it('offers the locale default paper only when the routine is on other paper', () => {
    const useDefault = (tree: ReactNode) =>
      findAll(tree, 'button').find((b) => textOf(b).includes('{routines.layout.useDefault}'));
    expect(useDefault(picker().tree)).toBeUndefined();
    const letter: LayoutChoice = { ...strip, paper: { size: 'Letter', orientation: 'landscape' } };
    const { tree, onChange } = picker({ layout: letter });
    (useDefault(tree)?.props['onClick'] as () => void)();
    expect(onChange).toHaveBeenCalledWith(strip);
  });
});

describe('LayoutPicker: colour mode and options (criterion 1)', () => {
  it('chooses black and white', () => {
    const { tree, onChange } = picker();
    expect(input(tree, 'layout-colour-colour').props['checked']).toBe(true);
    change(input(tree, 'layout-colour-bw'));
    expect(onChange).toHaveBeenCalledWith({ ...strip, options: { colourMode: 'bw' } });
  });

  it('shows the schema defaults for options that are not set and toggles them', () => {
    const { tree, onChange } = picker();
    expect(input(tree, 'layout-cut-lines').props['checked']).toBe(true);
    expect(input(tree, 'layout-show-times').props['checked']).toBe(true);
    expect(input(tree, 'layout-show-labels').props['checked']).toBe(true);
    expect(input(tree, 'layout-done-box').props['checked']).toBe(false);
    change(input(tree, 'layout-cut-lines'));
    expect(onChange).toHaveBeenLastCalledWith({ ...strip, options: { cutLines: false } });
    change(input(tree, 'layout-done-box'));
    expect(onChange).toHaveBeenLastCalledWith({ ...strip, options: { doneBox: true } });
    expect(input(tree, 'layout-done-area').props['checked']).toBe(false);
    change(input(tree, 'layout-done-area'));
    expect(onChange).toHaveBeenLastCalledWith({ ...strip, options: { doneArea: true } });
    expect(input(tree, 'layout-how-to-page').props['checked']).toBe(false);
    change(input(tree, 'layout-how-to-page'));
    expect(onChange).toHaveBeenLastCalledWith({ ...strip, options: { howToPage: true } });
  });

  it('has no cut lines and no Klaar card on now and next, which prints neither', () => {
    const { tree } = picker({ layout: { ...strip, template: 'now-next' } });
    expect(hasInput(tree, 'layout-cut-lines')).toBe(false);
    expect(hasInput(tree, 'layout-done-area')).toBe(false);
  });

  it('offers cards per page only for the cut-out cards', () => {
    const has = (tree: ReactNode) =>
      findAll(tree, 'select').some((s) => s.props['id'] === 'layout-cards');
    expect(has(picker().tree)).toBe(false);
    const cards: LayoutChoice = {
      ...strip,
      template: 'cut-out-cards',
      options: { cardsPerPage: 6 },
    };
    const { tree, onChange } = picker({ layout: cards });
    expect(select(tree, 'layout-cards').props['value']).toBe('6');
    change(select(tree, 'layout-cards'), '4');
    expect(onChange).toHaveBeenLastCalledWith({ ...cards, options: { cardsPerPage: 4 } });
    change(select(tree, 'layout-cards'), '');
    expect(onChange).toHaveBeenLastCalledWith({ ...cards, options: {} });
  });
});

describe('LayoutPicker: while a change saves', () => {
  it('marks the picker busy and still passes every choice on, so the page saves the last one', () => {
    // Arrow keys move through radios and selects: each press is a choice, and the one made
    // while another saves must not be lost (the page queues it).
    const { tree, onChange } = picker({ saving: true });
    expect((tree as El).props['aria-busy']).toBe(true);
    for (const el of [...findAll(tree, 'input'), ...findAll(tree, 'select')]) {
      expect(el.props['disabled']).toBeUndefined();
      expect(el.props['aria-disabled']).toBeUndefined();
    }
    change(input(tree, 'layout-template-now-next'));
    expect(onChange).toHaveBeenCalledWith({ ...strip, template: 'now-next' });
  });

  it('shows a failed layout save as an alert inside the picker', () => {
    expect(markup({ saveError: 'failed' })).toContain(
      '<p role="alert">Je wijziging is niet bewaard. Probeer opnieuw.</p>',
    );
    expect(markup()).not.toContain('role="alert"');
  });
});

describe('LayoutPicker: review fixes', () => {
  it('keeps a stored cards-per-page count that the list does not offer', () => {
    const cards: LayoutChoice = {
      ...strip,
      template: 'cut-out-cards',
      options: { cardsPerPage: 5 },
    };
    expect(markup({ layout: cards })).toContain('<option value="5" selected="">5</option>');
  });

  it('does not save a custom size that did not change', () => {
    const custom: LayoutChoice = {
      ...strip,
      paper: { size: 'custom', widthMm: 100, heightMm: 150 },
    };
    const { tree, onChange } = picker({ layout: custom });
    const form = findAll(tree, 'form')[0];
    const values: Record<string, string> = { width: '100', height: '150' };
    (form?.props['onSubmit'] as (e: unknown) => void)({
      preventDefault: () => {},
      currentTarget: { elements: { namedItem: (n: string) => ({ value: values[n] }) } },
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('names the paper group once: the select is labelled by the legend', () => {
    const html = markup();
    expect(html).toContain('<legend id="layout-paper-legend">Papierformaat</legend>');
    expect(html).toMatch(/<select id="layout-paper" aria-labelledby="layout-paper-legend"/);
    expect(html).not.toContain('for="layout-paper"');
  });
});

describe('LayoutPicker: markup', () => {
  it('labels every control and groups the radios with a legend', () => {
    const html = markup();
    expect(html).toContain('<h2 id="layout-title">Opmaak en papier</h2>');
    for (const id of [
      'layout-template-now-next',
      'layout-orientation-landscape',
      'layout-colour-bw',
      'layout-cut-lines',
    ]) {
      expect(html).toContain(`for="${id}"`);
    }
    expect(html).toContain('A4 (standaard)');
    expect(html.match(/<fieldset/g)?.length).toBeGreaterThanOrEqual(4);
  });
});

describe('LayoutPicker: one tip for the chosen layout', () => {
  it.each([
    ['vertical-strip', 'ooghoogte'],
    ['horizontal-row', 'links naar rechts'],
    ['cut-out-cards', 'Klaar-plek'],
    ['now-next', '‘Dan’'],
  ] as const)('%s', (template, words) => {
    const html = markup({ layout: { ...strip, template } });
    const tips = html.match(/<p class="layout-tip">[^<]*<\/p>/g) ?? [];
    expect(tips).toHaveLength(1);
    expect(tips[0]).toContain(words);
  });
});
