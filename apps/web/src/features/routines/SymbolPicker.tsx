import { useEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from 'react';
import { FormattedMessage } from 'react-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { fetchPicker, type PickerData, type PickerItem } from './routines-api';

// The visual symbol picker (S-23, A11Y-02, PIC-04): a modal dialog where the parent browses
// the symbols by category (no typing needed) or searches by word, and chooses one by its
// picture and name. Native <dialog>: Escape closes it and focus stays inside while it is
// open. Pictures are decoration (alt=""); the name is the button's text. Symbols come from
// the API's picker route, for the routine's language.

/** Categories of the concept list (evals/concepts/mvp-concepts.json) with a message. */
const NAMED_CATEGORIES = new Set([
  'activity',
  'calm',
  'daily',
  'dressing',
  'home',
  'hygiene',
  'meal',
  'place',
  'play',
  'school',
  'sleep',
  'social',
  'sport',
  'transition',
  'travel',
]);

/** routine.schema.json `$defs.label.maxLength`, also the API's search limit. */
const MAX_QUERY_LENGTH = 80;

export interface PickerViewProps {
  title: ReactNode;
  data: PickerData;
  status: 'loading' | 'ready' | 'failed';
  category: string;
  query: string;
  onCategory: (category: string) => void;
  onSearch: (query: string) => void;
  onChoose: (item: PickerItem) => void;
  /** The close button. */
  onClose: () => void;
  /** The dialog closed (Escape, or the close button). */
  onDialogClose?: () => void;
  dialogRef?: Ref<HTMLDialogElement>;
  /** A new value empties the search box (a category was chosen). */
  searchKey?: number;
}

const categoryName = (id: string): ReactNode =>
  NAMED_CATEGORIES.has(id) ? <FormattedMessage id={`routines.category.${id}`} /> : id;

/**
 * The picker dialogs' panel (design 6.3): a raised surface, rounded, over a dimmed page. Native
 * <dialog> keeps its own centring (margin auto) and its hidden state while closed, so the
 * panel sets no display or margin of its own.
 */
export const DIALOG_PANEL =
  'max-h-[90vh] max-w-[calc(100%-2rem)] overflow-y-auto rounded-xl border border-line bg-surface p-4 font-sans text-ink shadow-xl backdrop:bg-ink/40 sm:p-6';

/** A picture button in the picker's results: the picto on white with a thin line. */
export const RESULT_BUTTON =
  'm-0 flex min-h-12 w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-line bg-surface p-2 font-sans text-sm text-ink hover:border-accent focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accent';

/** The value of a named form control, read without FormData so tests need no DOM. */
const fieldValue = (form: HTMLFormElement, name: string): string => {
  const item = form.elements.namedItem(name) as { value?: unknown } | null;
  return typeof item?.value === 'string' ? item.value : '';
};

/** A plain function, not a component, so tests can read its element tree. */
export function SymbolPickerView({
  title,
  data,
  status,
  category,
  query,
  onCategory,
  onSearch,
  onChoose,
  onClose,
  onDialogClose,
  dialogRef,
  searchKey,
}: PickerViewProps) {
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSearch(fieldValue(event.currentTarget, 'q').normalize('NFC').trim());
  };
  let body: ReactNode;
  if (status === 'loading') {
    body = (
      <p role="status" className="m-0">
        <FormattedMessage id="routines.picker.loading" />
      </p>
    );
  } else if (status === 'failed') {
    body = (
      <p role="alert" className="m-0 text-danger">
        <FormattedMessage id="routines.picker.failed" />
      </p>
    );
  } else if (data.results.length === 0) {
    body =
      category === '' && query === '' ? null : (
        <p role="status" className="m-0">
          <FormattedMessage id="routines.picker.noResults" />
        </p>
      );
  } else {
    body = (
      <ul
        className="picker-results m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2 p-0"
        aria-labelledby="symbol-picker-results"
      >
        {data.results.map((item) => (
          <li key={`${item.conceptId} ${item.symbol.setId} ${item.symbol.symbolId}`}>
            <button type="button" className={RESULT_BUTTON} onClick={() => onChoose(item)}>
              {item.imageUrl ? (
                <img
                  src={item.imageUrl}
                  alt=""
                  width={64}
                  height={64}
                  className="size-16 object-contain"
                />
              ) : null}
              <span>{item.name}</span>
            </button>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <dialog
      ref={dialogRef}
      className={`symbol-picker w-[60rem] ${DIALOG_PANEL}`}
      aria-labelledby="symbol-picker-title"
      onClose={onDialogClose}
    >
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="symbol-picker-title" className="m-0 text-xl font-semibold">
            {title}
          </h2>
          <Button type="button" variant="secondary" onClick={onClose}>
            <FormattedMessage id="routines.picker.close" />
          </Button>
        </div>
        <p className="m-0">
          <FormattedMessage id="routines.picker.hint" />
        </p>
        <section aria-labelledby="symbol-picker-categories" className="grid gap-2">
          <h3 id="symbol-picker-categories" className="m-0 text-base font-semibold">
            <FormattedMessage id="routines.picker.categories" />
          </h3>
          <div className="flex flex-wrap gap-2">
            {data.categories.map((c) => (
              <Button
                key={c.id}
                type="button"
                variant="secondary"
                // Pressed is filled, so it stays distinct from the focus outline; it shows at once (no fade).
                className="aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-accent-ink aria-pressed:transition-none aria-pressed:hover:bg-accent"
                aria-pressed={c.id === category}
                onClick={() => onCategory(c.id === category ? '' : c.id)}
              >
                {categoryName(c.id)}{' '}
                <span className="count font-normal">
                  <FormattedMessage
                    id="routines.picker.categoryCount"
                    values={{ count: c.count }}
                  />
                </span>
              </Button>
            ))}
          </div>
        </section>
        <form className="flex flex-row flex-wrap items-end gap-2" role="search" onSubmit={search}>
          <div className="grid min-w-0 flex-1 basis-60 gap-2">
            <Label className="flex-row" htmlFor="symbol-picker-search">
              <FormattedMessage id="routines.picker.search" />
            </Label>
            <Input
              key={searchKey}
              type="search"
              id="symbol-picker-search"
              name="q"
              defaultValue={query}
              maxLength={MAX_QUERY_LENGTH}
            />
          </div>
          <Button type="submit" variant="secondary">
            <FormattedMessage id="routines.picker.searchButton" />
          </Button>
        </form>
        <h3 id="symbol-picker-results" className="m-0 text-base font-semibold">
          <FormattedMessage id="routines.picker.results" />
        </h3>
        {body}
      </div>
    </dialog>
  );
}

/** The picker as a modal dialog: it loads the categories, then each category or search. */
export function SymbolPickerDialog({
  locale,
  title,
  onChoose,
  onClose,
  fetchImpl,
  initialQuery = '',
}: {
  /** The routine's language: names and search words are in it. */
  locale: string;
  title: ReactNode;
  /**
   * A first search, so the picker opens with pictures instead of an empty list: the step's
   * name when it changes a step's picture (review 30 Nov 2026). Empty opens on the categories.
   */
  initialQuery?: string;
  onChoose: (item: PickerItem) => void;
  onClose: () => void;
  fetchImpl?: typeof fetch;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [category, setCategory] = useState('');
  const [query, setQuery] = useState(() =>
    [...initialQuery.normalize('NFC').trim()].slice(0, MAX_QUERY_LENGTH).join(''),
  );
  const [searchKey, setSearchKey] = useState(0);
  const [status, setStatus] = useState<PickerViewProps['status']>('loading');
  const [data, setData] = useState<PickerData>({ categories: [], results: [] });

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  useEffect(() => {
    let active = true;
    void fetchPicker(locale, { category, q: query }, fetchImpl).then((result) => {
      if (!active) return;
      if (result === 'failed') setStatus('failed');
      else {
        setData(result);
        setStatus('ready');
      }
    });
    return () => {
      active = false;
    };
  }, [locale, category, query, fetchImpl]);

  // Browse and search are separate ways in, so a search never hides results behind a category
  // the parent chose earlier: a category clears the search and a search looks in every
  // category. Only a change loads again; the same choice keeps what is on screen.
  const pickCategory = (next: string) => {
    if (next === category && query === '') return;
    setStatus('loading');
    setCategory(next);
    if (query !== '') {
      setQuery('');
      setSearchKey((k) => k + 1);
    }
  };
  const search = (next: string) => {
    if (next === query && category === '') return;
    setStatus('loading');
    setQuery(next);
    setCategory('');
  };
  const choose = (item: PickerItem) => {
    // Closing first gives focus back to the button that opened the picker, inside the step.
    dialog.current?.close();
    onChoose(item);
  };
  const close = () => dialog.current?.close();

  return (
    <PickerView
      title={title}
      data={data}
      status={status}
      category={category}
      query={query}
      searchKey={searchKey}
      dialogRef={dialog}
      onCategory={pickCategory}
      onSearch={search}
      onChoose={choose}
      onClose={close}
      onDialogClose={onClose}
    />
  );
}

/** The view as a component, so the dialog ref is only passed on, never read in render. */
const PickerView = (props: PickerViewProps) => SymbolPickerView(props);
