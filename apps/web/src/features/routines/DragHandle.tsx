import { GripVertical } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { useIntl } from 'react-intl';
import { cn } from '@/lib/cn';
import { dropIndex } from './drag-order';

// The drag handle beside a step card's button (design 6.2, Task 4): drag the card to another
// place with a mouse or a finger. Pointer events only (no HTML5 drag, which touch lacks). A drag
// starts on the handle; from then on the document listens for the pointer's moves, its release
// and Escape, so the drag follows the pointer anywhere on the page. The pointer is also captured
// so it keeps following outside the window; if capture fails the document listeners still carry
// the drag, and if capture is lost mid-drag the drag is cancelled, so it never stays stuck. The
// cards stay in place while one is dragged: the dragged card is lifted and a line shows where it
// will land, both set as `data-drag` on the list's <li> elements and styled by StepCard. A drop
// up to DROP_MARGIN above or below the list lands first or last; farther away, beside the list,
// on the card's own place, after Escape or pointercancel, nothing moves. The handle is hidden
// from screen readers and out of the tab order: the keyboard and screen readers use Up and Down
// (WCAG 2.5.7). While an edit saves it does nothing.

/** How far above or below the list a drop still lands first or last, in CSS pixels. */
export const DROP_MARGIN = 64;

interface DragHandleProps {
  /** The step's label, for the handle's tooltip. */
  label: string;
  /** An edit is being saved: a drag does not start. */
  disabled: boolean;
  /** Called on a drop at another index of the list. */
  onDragTo: (toIndex: number) => void;
  /** The list of cards (an <ol> of <li>), read when a drag starts. */
  listRef: RefObject<HTMLOListElement | null>;
  /** The index of this handle's card. */
  index: number;
}

interface Drag {
  pointerId: number;
  /** Ends the drag; with `drop`, moves the card if the pointer is over a new place. */
  end: (drop?: globalThis.PointerEvent) => void;
}

/** The cards of the list, in order. */
const cardsOf = (list: HTMLOListElement) =>
  Array.from(list.children).filter((child): child is HTMLLIElement => child.tagName === 'LI');

/**
 * Where a pointer at (x, y) drops the card at `from`: undefined beside the list or more than
 * DROP_MARGIN above or below it.
 */
const targetOf = (list: HTMLOListElement, from: number, x: number, y: number) => {
  const box = list.getBoundingClientRect();
  if (x < box.left || x > box.right) return undefined;
  if (y < box.top - DROP_MARGIN || y > box.bottom + DROP_MARGIN) return undefined;
  const midpoints = cardsOf(list).map((li) => {
    const card = li.getBoundingClientRect();
    return card.top + card.height / 2;
  });
  return dropIndex(y, midpoints, from);
};

/** Lifts the card at `from` and marks the drop target; `to` undefined marks only the lift. */
const mark = (list: HTMLOListElement, from: number, to: number | undefined) => {
  cardsOf(list).forEach((li, i) => {
    let value: string | undefined;
    if (i === from) value = 'lifted';
    else if (i === to) value = to < from ? 'before' : 'after';
    if (value) li.dataset['drag'] = value;
    else delete li.dataset['drag'];
  });
};

const unmark = (list: HTMLOListElement) => {
  for (const li of cardsOf(list)) delete li.dataset['drag'];
};

/** Unicode isolates around a label in a plain string (an attribute cannot hold <bdi>). */
const isolate = (text: string) => `⁨${text}⁩`;

export function DragHandle(props: DragHandleProps) {
  const { label, disabled, onDragTo, listRef, index } = props;
  const intl = useIntl();
  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState(false);

  // A card that unmounts mid-drag leaves no listeners or marks behind.
  useEffect(() => {
    const current = drag;
    return () => current.current?.end();
  }, []);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const list = listRef.current;
    if (disabled || drag.current || !list || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const { pointerId } = event;
    const doc = handle.ownerDocument;
    const from = index;

    const onMove = (e: globalThis.PointerEvent) => {
      if (e.pointerId === pointerId) mark(list, from, targetOf(list, from, e.clientX, e.clientY));
    };
    const onUp = (e: globalThis.PointerEvent) => {
      if (e.pointerId === pointerId) end(e);
    };
    const onCancel = (e: globalThis.PointerEvent) => {
      if (e.pointerId === pointerId) end();
    };
    // The handle never has focus; capture phase, before the open card's own Escape closes it.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      end();
    };
    // Capture lost before the release (the pointer's release ends the drag first): cancel.
    const onLostCapture = (e: globalThis.PointerEvent) => {
      if (e.pointerId === pointerId) end();
    };

    const end = (drop?: globalThis.PointerEvent) => {
      if (drag.current?.pointerId !== pointerId) return;
      drag.current = null;
      doc.removeEventListener('pointermove', onMove);
      doc.removeEventListener('pointerup', onUp);
      doc.removeEventListener('pointercancel', onCancel);
      doc.removeEventListener('keydown', onKeyDown, true);
      handle.removeEventListener('lostpointercapture', onLostCapture);
      unmark(list);
      setDragging(false);
      try {
        if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      } catch {
        // The capture is gone already; nothing to release.
      }
      const to = drop ? targetOf(list, from, drop.clientX, drop.clientY) : undefined;
      if (to !== undefined && to !== from) onDragTo(to);
    };

    drag.current = { pointerId, end };
    doc.addEventListener('pointermove', onMove);
    doc.addEventListener('pointerup', onUp);
    doc.addEventListener('pointercancel', onCancel);
    doc.addEventListener('keydown', onKeyDown, true);
    try {
      handle.setPointerCapture(pointerId);
      handle.addEventListener('lostpointercapture', onLostCapture);
    } catch {
      // No capture: the document listeners carry the drag while the pointer is on the page.
    }
    setDragging(true);
    mark(list, from, undefined);
  };

  return (
    <div
      data-slot="drag-handle"
      aria-hidden="true"
      tabIndex={-1}
      title={intl.formatMessage({ id: 'cards.drag' }, { label: isolate(label) })}
      className={cn(
        'flex size-12 touch-none items-center justify-center rounded-full text-ink select-none',
        disabled ? 'cursor-default' : dragging ? 'cursor-grabbing' : 'cursor-grab',
      )}
      onPointerDown={onPointerDown}
    >
      <GripVertical aria-hidden className="size-6" />
    </div>
  );
}
