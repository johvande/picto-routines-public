import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  previewArrived,
  previewOnScreen,
  previewRequested,
  schedulePreview,
  type PreviewState,
  type StoredPreview,
} from './preview-state';
import type { Preview, PreviewResult } from './routines-api';

const page = (version: number): Preview => ({
  version,
  pageCount: 1,
  pages: [`data:image/png;base64,AAAA${version}`],
  warnings: [],
});

describe('schedulePreview: debounce, abort and late answers (S-24)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A store like the page's useState, and a fetch the test answers by hand. */
  function harness(initial?: StoredPreview) {
    let stored = initial;
    const calls: { signal: AbortSignal; answer: (r: PreviewResult) => void }[] = [];
    const schedule = (version: number) =>
      schedulePreview({
        routine: 'c1/r1',
        version,
        delayMs: 500,
        fetch: (signal) =>
          new Promise<PreviewResult>((resolve) => calls.push({ signal, answer: resolve })),
        update: (fn) => {
          stored = fn(stored);
        },
      });
    return {
      schedule,
      calls,
      get stored() {
        return stored;
      },
    };
  }

  it('asks only after the quiet time, then stores the answer', async () => {
    const h = harness();
    h.schedule(1);
    await vi.advanceTimersByTimeAsync(499);
    expect(h.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.calls).toHaveLength(1);
    expect(h.stored).toEqual({ routine: 'c1/r1', state: { status: 'loading', version: 1 } });
    h.calls[0]?.answer({ preview: page(1) });
    await vi.runAllTimersAsync();
    expect(h.stored).toEqual({ routine: 'c1/r1', state: { status: 'ready', preview: page(1) } });
  });

  it('never asks for a version replaced within the quiet time', async () => {
    const h = harness();
    const cancel = h.schedule(1);
    await vi.advanceTimersByTimeAsync(300);
    cancel();
    h.schedule(2);
    await vi.advanceTimersByTimeAsync(500);
    expect(h.calls).toHaveLength(1);
    expect(h.stored?.state).toEqual({ status: 'loading', version: 2 });
  });

  it('aborts a request in flight and keeps the last pages, not a failure', async () => {
    const h = harness({ routine: 'c1/r1', state: { status: 'ready', preview: page(1) } });
    const cancel = h.schedule(2);
    await vi.advanceTimersByTimeAsync(500);
    cancel();
    expect(h.calls[0]?.signal.aborted).toBe(true);
    // fetchPreview turns the abort into a failure; it must not land.
    h.calls[0]?.answer({ error: 'failed' });
    await vi.runAllTimersAsync();
    expect(h.stored?.state).toEqual({ status: 'loading', version: 2, last: page(1) });
    expect(previewOnScreen(h.stored, 'c1/r1', 3)).toEqual({
      status: 'loading',
      version: 3,
      last: page(1),
    });
  });
});

describe('previewOnScreen (S-24)', () => {
  it('is the stored state when it is for this routine and version', () => {
    const stored = { routine: 'c1/r1', state: { status: 'ready', preview: page(2) } as const };
    expect(previewOnScreen(stored, 'c1/r1', 2)).toBe(stored.state);
  });

  it('is updating, with the last pages, for a newer version of the same routine', () => {
    const stored = { routine: 'c1/r1', state: { status: 'ready', preview: page(2) } as const };
    expect(previewOnScreen(stored, 'c1/r1', 3)).toEqual({
      status: 'loading',
      version: 3,
      last: page(2),
    });
  });

  it('never shows the pages of another routine or child', () => {
    const stored = { routine: 'c1/r1', state: { status: 'ready', preview: page(2) } as const };
    expect(previewOnScreen(stored, 'c2/r1', 2)).toEqual({ status: 'loading', version: 2 });
    expect(previewOnScreen(undefined, 'c1/r1', 1)).toEqual({ status: 'loading', version: 1 });
  });

  it('is idle without a routine on screen', () => {
    const stored = { routine: 'c1/r1', state: { status: 'ready', preview: page(2) } as const };
    expect(previewOnScreen(stored, undefined, undefined)).toEqual({ status: 'idle' });
  });
});

describe('preview state (S-24)', () => {
  it('starts idle and loads a version', () => {
    expect(previewRequested({ status: 'idle' }, 1)).toEqual({ status: 'loading', version: 1 });
  });

  it('shows the pages of the version it asked for', () => {
    const loading = previewRequested({ status: 'idle' }, 1);
    expect(previewArrived(loading, 1, { preview: page(1) })).toEqual({
      status: 'ready',
      preview: page(1),
    });
  });

  it('keeps the last pages on screen, marked as updating, while a newer version loads', () => {
    const ready: PreviewState = { status: 'ready', preview: page(1) };
    expect(previewRequested(ready, 2)).toEqual({ status: 'loading', version: 2, last: page(1) });
  });

  it('ignores an answer for an older version', () => {
    const loading = previewRequested(previewRequested({ status: 'idle' }, 1), 2);
    expect(previewArrived(loading, 1, { preview: page(1) })).toBe(loading);
  });

  it('ignores an answer when nothing is loading', () => {
    const ready: PreviewState = { status: 'ready', preview: page(2) };
    expect(previewArrived(ready, 2, { preview: page(2) })).toBe(ready);
  });

  it('drops the old pages on a refusal: they no longer show what would print', () => {
    const loading = previewRequested({ status: 'ready', preview: page(1) }, 2);
    expect(previewArrived(loading, 2, { error: 'refused', reason: 'paper-too-small' })).toEqual({
      status: 'error',
      version: 2,
      error: 'refused',
      reason: 'paper-too-small',
    });
  });

  it('keeps the error kind for other failures', () => {
    const loading = previewRequested({ status: 'idle' }, 3);
    expect(previewArrived(loading, 3, { error: 'unavailable' })).toEqual({
      status: 'error',
      version: 3,
      error: 'unavailable',
    });
    expect(previewArrived(loading, 3, { error: 'stale' })).toEqual({
      status: 'error',
      version: 3,
      error: 'stale',
    });
  });
});
