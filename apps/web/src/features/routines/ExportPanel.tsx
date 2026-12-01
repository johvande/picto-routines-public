import { FormattedMessage } from 'react-intl';
import { Button } from '@/components/ui/button';
import type { ExportState } from './export-flow';
import { REFUSAL_MESSAGES } from './PreviewPanel';

// Export PDF (S-25, PDF-05, OFF-01): one button makes the PDF of the version on screen,
// downloads it and keeps a copy on this device for offline reprints. The "print at 100
// percent" hint describes the button, so screen readers hear it with the button. The status
// line is always in the page; a refusal names the fix like the preview does, except a step
// without a picture: the preview panel already says that, so here it speaks of the PDF.

const REFUSALS = {
  ...REFUSAL_MESSAGES,
  'unresolved-steps': 'routines.export.error.unresolvedSteps',
} as const;

const ERROR_MESSAGES = {
  'login-required': 'routines.editor.loginRequired',
  stale: 'routines.export.error.stale',
  unavailable: 'routines.export.error.unavailable',
  timeout: 'routines.export.error.timeout',
  'too-large': 'routines.export.error.tooLarge',
  failed: 'routines.export.error.failed',
} as const;

export function ExportPanel({
  state,
  disabled,
  onExport,
}: {
  state: ExportState;
  /** A save runs: the version on screen is about to change. */
  disabled: boolean;
  onExport: () => void;
}) {
  const busy = state.status === 'busy';
  let status = null;
  if (busy) status = <FormattedMessage id="routines.export.busy" />;
  if (state.status === 'done') {
    status = (
      <FormattedMessage
        id={state.savedOnDevice ? 'routines.export.done' : 'routines.export.doneNotSaved'}
      />
    );
  }
  return (
    <section className="export-panel" aria-labelledby="export-title">
      <h2 id="export-title">
        <FormattedMessage id="routines.export.title" />
      </h2>
      <p id="export-hint">
        <FormattedMessage id="routines.export.hint" />
      </p>
      {/* aria-disabled, not disabled: the button keeps focus while the PDF is made. The main
          action of the page, so it has the same look as "Kaartjes maken". */}
      <Button
        type="button"
        size="lg"
        aria-describedby="export-hint"
        aria-disabled={busy || disabled}
        onClick={() => {
          if (!busy && !disabled) onExport();
        }}
      >
        <FormattedMessage id="routines.export.button" />
      </Button>
      <p role="status" aria-live="polite">
        {status}
      </p>
      {state.status === 'error' ? (
        <p role="alert">
          <FormattedMessage
            id={state.error === 'refused' ? REFUSALS[state.reason] : ERROR_MESSAGES[state.error]}
          />
        </p>
      ) : null}
      <p>
        <a href="/saved">
          <FormattedMessage id="routines.export.savedLink" />
        </a>
      </p>
      <p>
        <a href="/guide">
          <FormattedMessage id="routines.export.guideLink" />
        </a>
      </p>
    </section>
  );
}
