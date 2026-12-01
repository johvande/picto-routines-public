import type { DraftStep, PickerItem, SetSymbol } from './routines-api';

// The other pictos an open card offers (design 6.2): the picker's search results for the
// step's label, minus the picto the step shows now and minus repeats, in the search's order.

/** One symbol, whatever its set version: the same picture for the parent. */
const sameSymbol = (a: SetSymbol, b: SetSymbol) => a.setId === b.setId && a.symbolId === b.symbolId;

export function alternativesFor(
  step: DraftStep,
  results: readonly PickerItem[],
  max = 5,
): PickerItem[] {
  const current = step.symbol.kind === 'set' ? step.symbol : undefined;
  const kept: PickerItem[] = [];
  for (const item of results) {
    if (kept.length >= max) break;
    if (current && sameSymbol(item.symbol, current)) continue;
    if (kept.some((k) => sameSymbol(k.symbol, item.symbol))) continue;
    kept.push(item);
  }
  return kept;
}
