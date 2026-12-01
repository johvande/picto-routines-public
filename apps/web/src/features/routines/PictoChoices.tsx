import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

// A row of large picto buttons (design 6.2): the other pictos in an open card, and the 3
// candidates of an unsure card. Each choice is the picto on white with a thin line and its
// name under it; the name is the button's only text, so it is its accessible name. While an
// edit saves, the buttons stay focusable but do nothing (aria-disabled). A plain function
// without hooks, so tests can read its element tree.

export interface PictoChoice {
  key: string;
  name: string;
  imageUrl: string | null;
}

export function PictoChoices(props: {
  legend: ReactNode;
  choices: PictoChoice[];
  saving: boolean;
  onChoose: (key: string) => void;
  tone?: 'plain' | 'unsure';
}) {
  const { saving, onChoose } = props;
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend
        className={cn(
          'mb-2 p-0 font-sans font-semibold',
          props.tone === 'unsure' ? 'text-unsure-ink' : 'text-ink',
        )}
      >
        {props.legend}
      </legend>
      <div className="flex flex-wrap gap-2">
        {props.choices.map((choice) => (
          <button
            key={choice.key}
            type="button"
            data-slot="picto-choice"
            aria-disabled={saving}
            onClick={() => {
              if (!saving) onChoose(choice.key);
            }}
            className="m-0 flex size-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-line bg-surface p-1 font-sans text-xs text-ink hover:border-accent focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <span aria-hidden className="flex size-14 shrink-0 items-center justify-center">
              {choice.imageUrl ? (
                <img
                  src={choice.imageUrl}
                  alt=""
                  width={56}
                  height={56}
                  className="size-full object-contain"
                />
              ) : null}
            </span>
            <span className="line-clamp-2 max-w-full text-center leading-tight break-words">
              {choice.name}
            </span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}
