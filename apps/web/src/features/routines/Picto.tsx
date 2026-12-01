import { FormattedMessage } from 'react-intl';
import { cn } from '@/lib/cn';
import { symbolKey, type Draft, type DraftStep, type SetSymbol } from './routines-api';

// A step's current picto and its name, for the step card (design 6.2). Plain functions
// without hooks, so tests can read their element tree.

/** The symbol's name in the account language, or its ID when the API sent no display data. */
export const symbolName = (draft: Draft, symbol: SetSymbol): string =>
  draft.symbols[symbolKey(symbol)]?.name ?? symbol.symbolId;

/**
 * The picto on white with a thin line (never tinted, CLAUDE.md 10); a text name without image.
 * Hidden from screen readers: its name is read elsewhere (the current picto's name).
 */
export function Picto({
  draft,
  step,
  className,
}: {
  draft: Draft;
  step: DraftStep;
  className?: string;
}) {
  const box = cn(
    'flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-surface p-1 text-center text-xs text-ink',
    className,
  );
  const { symbol } = step;
  if (symbol.kind === 'set') {
    const url = draft.symbols[symbolKey(symbol)]?.imageUrl;
    return (
      <span className={box} aria-hidden>
        {url ? (
          <img src={url} alt="" width={64} height={64} className="size-full object-contain" />
        ) : (
          symbolName(draft, symbol)
        )}
      </span>
    );
  }
  if (symbol.kind === 'photo') {
    const url = draft.photos[symbol.photoId];
    return (
      <span className={box} aria-hidden>
        {url ? (
          <img src={url} alt="" width={64} height={64} className="size-full object-cover" />
        ) : (
          <FormattedMessage id="routines.steps.ownPhoto" />
        )}
      </span>
    );
  }
  return (
    <span className={cn(box, 'border-dashed border-line-strong')} aria-hidden>
      <FormattedMessage id="routines.steps.noPicture" />
    </span>
  );
}

/** The name of the current picto as text: the symbol name, "own photo" or "no picture yet". */
export function PictoName({ draft, step }: { draft: Draft; step: DraftStep }) {
  const { symbol } = step;
  if (symbol.kind === 'set') return <>{symbolName(draft, symbol)}</>;
  if (symbol.kind === 'photo') return <FormattedMessage id="routines.steps.ownPhoto" />;
  return <FormattedMessage id="routines.steps.noPicture" />;
}
