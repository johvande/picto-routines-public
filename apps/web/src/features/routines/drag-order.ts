// Where a dragged step card lands (design 6.2, Task 4). The cards keep their place while one is
// dragged; the drop index is read from the pointer and the vertical midpoints of the cards.

/**
 * The index the dragged card lands on: the count of card midpoints above `pointerY`, less one
 * when its own midpoint is among them (its slot empties as it moves). Returns `fromIndex` when
 * the card does not move. `cardMidpoints` are in list order.
 */
export function dropIndex(
  pointerY: number,
  cardMidpoints: readonly number[],
  fromIndex: number,
): number {
  const above = cardMidpoints.filter((midpoint) => midpoint < pointerY).length;
  const own = (cardMidpoints[fromIndex] ?? Infinity) < pointerY ? 1 : 0;
  return above - own;
}
