// State of the print preview (S-24, PDF-07) and the steps between states. The page asks
// for the preview of the version on screen, debounced; only the answer for the version last
// asked for lands, so a slow answer for an older version never replaces a newer one.
import type { Preview, PreviewRefusal, PreviewResult } from './routines-api';

export type PreviewError = Exclude<PreviewResult, { preview: Preview }>['error'];

export type PreviewState =
  | { status: 'idle' }
  /** `last`: the pages of an older version, shown as updating until the new ones arrive. */
  | { status: 'loading'; version: number; last?: Preview }
  | { status: 'ready'; preview: Preview }
  | { status: 'error'; version: number; error: PreviewError; reason?: PreviewRefusal };

/** The preview state the page keeps, for one routine of one child (`childId/routineId`). */
export interface StoredPreview {
  routine: string;
  state: PreviewState;
}

/**
 * What the preview shows for the routine and version on screen, derived on every render: the
 * stored state when it is for that version, else "updating" (with the last pages of the same
 * routine only, never another child's), else idle without a routine.
 */
export function previewOnScreen(
  stored: StoredPreview | undefined,
  routine: string | undefined,
  version: number | undefined,
): PreviewState {
  if (routine === undefined || version === undefined) return { status: 'idle' };
  if (!stored || stored.routine !== routine) return { status: 'loading', version };
  const { state } = stored;
  const forVersion =
    state.status === 'ready' ? state.preview.version : state.status === 'idle' ? 0 : state.version;
  return forVersion === version ? state : previewRequested(state, version);
}

/**
 * Asks for the preview of one version once `delayMs` passed without a newer one (PDF-07).
 * Returns the cleanup the page runs when the version changes: it cancels the timer and aborts
 * a request in flight. An aborted request's answer never lands, so the last pages stay on
 * screen, dimmed, until the newer version's pages arrive.
 */
export function schedulePreview(args: {
  /** `childId/routineId` of the routine on screen. */
  routine: string;
  version: number;
  delayMs: number;
  fetch: (signal: AbortSignal) => Promise<PreviewResult>;
  update: (next: (stored: StoredPreview | undefined) => StoredPreview | undefined) => void;
}): () => void {
  const { routine, version } = args;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    args.update((s) => ({
      routine,
      state: previewRequested(s?.routine === routine ? s.state : { status: 'idle' }, version),
    }));
    void args.fetch(controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      args.update((s) =>
        s?.routine === routine ? { routine, state: previewArrived(s.state, version, result) } : s,
      );
    });
  }, args.delayMs);
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}

export function previewRequested(state: PreviewState, version: number): PreviewState {
  const last =
    state.status === 'ready' ? state.preview : state.status === 'loading' ? state.last : undefined;
  return { status: 'loading', version, ...(last && { last }) };
}

export function previewArrived(
  state: PreviewState,
  version: number,
  result: PreviewResult,
): PreviewState {
  if (state.status !== 'loading' || state.version !== version) return state;
  if ('preview' in result) return { status: 'ready', preview: result.preview };
  // An error drops the old pages: they no longer show what would print.
  return {
    status: 'error',
    version,
    error: result.error,
    ...(result.error === 'refused' && { reason: result.reason }),
  };
}
