import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PictoChoices } from './PictoChoices';

type Props = Parameters<typeof PictoChoices>[0];
const props = (over: Partial<Props> = {}): Props => ({
  legend: 'Andere prenten',
  choices: [
    { key: 'a', name: 'wachten', imageUrl: 'https://symbols.example/wait.svg' },
    { key: 'b', name: 'rusten', imageUrl: null },
  ],
  saving: false,
  onChoose: () => {},
  ...over,
});
const html = (over: Partial<Props> = {}) => renderToStaticMarkup(PictoChoices(props(over)));

type El = ReactElement<Record<string, unknown>>;
function findAll(node: ReactNode, type: unknown): El[] {
  if (Array.isArray(node)) return (node as ReactNode[]).flatMap((n) => findAll(n, type));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const own = node.type === type ? [node] : [];
  return [...own, ...findAll(node.props['children'] as ReactNode, type)];
}
const buttons = (over: Partial<Props> = {}) => findAll(PictoChoices(props(over)), 'button');
const click = (el: El | undefined) => (el?.props['onClick'] as () => void)();

describe('PictoChoices', () => {
  it('is a fieldset with a visible legend', () => {
    expect(html()).toMatch(/<fieldset[^>]*><legend[^>]*>Andere prenten<\/legend>/);
  });

  it('shows each choice as a large button: the picto on white, then its name once', () => {
    const out = html();
    expect(out.match(/<button[^>]*class="[^"]*size-24[^"]*"/g)).toHaveLength(2);
    expect(out).toContain('bg-surface');
    expect(out).toContain('<img src="https://symbols.example/wait.svg" alt=""');
    // The name is the button's only text, so it is its accessible name.
    expect(out.match(/wachten/g)).toHaveLength(1);
    expect(out.match(/rusten/g)).toHaveLength(1);
    expect(out).toMatch(/<span aria-hidden="true"[^>]*><img/);
  });

  it('chooses by key, but not while saving (aria-disabled, still focusable)', () => {
    const onChoose = vi.fn();
    click(buttons({ onChoose })[1]);
    expect(onChoose).toHaveBeenCalledWith('b');
    const saving = buttons({ onChoose, saving: true });
    for (const b of saving) {
      expect(b.props['aria-disabled']).toBe(true);
      expect(b.props['disabled']).toBeUndefined();
    }
    click(saving[0]);
    expect(onChoose).toHaveBeenCalledTimes(1);
  });

  it('colours the legend amber for the unsure card, ink otherwise', () => {
    expect(html({ tone: 'unsure' })).toMatch(/<legend class="[^"]*text-unsure-ink/);
    expect(html()).toMatch(/<legend class="[^"]*text-ink/);
  });
});
