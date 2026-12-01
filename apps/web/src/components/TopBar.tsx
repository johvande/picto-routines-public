import type { MessageId } from '@picto/i18n';
import { Menu, Pencil } from 'lucide-react';
import { Fragment, useRef, useState, type FormEvent } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { hasEmoji } from '@/lib/printable';
import type { SessionState } from '@/features/auth/auth-api';
import type { RoutineBarInfo } from './routine-bar';

/** One entry of the ☰ menu: a link, or the logout action. */
export type MenuEntry = { id: MessageId; href: string } | { id: 'auth.logout'; action: 'logout' };

/** Tips and how-to: plain text, so it is offered with and without a session. */
const GUIDE_LINK: MenuEntry = { id: 'nav.guide', href: '/guide' };

const SESSION_LINKS: readonly MenuEntry[] = [
  // The type screen, with the text box empty (design 6.4).
  { id: 'nav.newRoutine', href: '/' },
  { id: 'nav.children', href: '/children' },
  // The saved routines are listed per child, so the way there is the children page.
  { id: 'nav.savedRoutines', href: '/children' },
  { id: 'nav.saved', href: '/saved' },
  GUIDE_LINK,
  { id: 'nav.settings', href: '/settings/privacy' },
  { id: 'nav.account', href: '/settings/account' },
  { id: 'nav.credits', href: '/credits' },
  { id: 'nav.privacy', href: '/privacy' },
];

/**
 * The ☰ menu, in order. Logout only with a session. Without one (the API said so): login, the
 * tips, credits and the privacy notice. While the session loads or when /me failed: only what
 * works on this device, the saved PDFs, the tips, the credits and the privacy notice.
 */
export function menuEntries(session: SessionState): MenuEntry[] {
  switch (session.status) {
    case 'in':
      return [...SESSION_LINKS, { id: 'auth.logout', action: 'logout' }];
    case 'out':
      return [
        { id: 'nav.login', href: '/login' },
        GUIDE_LINK,
        { id: 'nav.credits', href: '/credits' },
        { id: 'nav.privacy', href: '/privacy' },
      ];
    case 'loading':
    case 'unknown':
      return [
        { id: 'nav.saved', href: '/saved' },
        GUIDE_LINK,
        { id: 'nav.credits', href: '/credits' },
        { id: 'nav.privacy', href: '/privacy' },
      ];
  }
}

interface TopBarProps {
  /** The parent's session; `loading` during static rendering. */
  session: SessionState;
  onLogout: () => void;
  /** The routine on screen, while the editor shows one. */
  routine?: RoutineBarInfo;
}

/** Ref callback that moves focus to the title field when it opens. */
const focusField = (element: HTMLInputElement | null) => element?.focus();

/**
 * The routine at the start of the bar: child and title on one line, under it the save status
 * (a live region, so each change is read out) and the title check. With `onRename` the title
 * can be changed in place (issue #70): a pencil button opens a field under the title; Bewaren
 * stores it as the next version, Annuleren or Escape closes it, and focus goes back to the
 * pencil. Same rules as the editor: NFC, trimmed, not empty; the API checks the rest.
 */
function RoutineInfo({ routine }: { routine: RoutineBarInfo }) {
  const intl = useIntl();
  // The routine the field was opened for: another routine on screen closes it, so a title
  // typed for one routine is never stored on the next (Bugbot on #90).
  const [renamingFor, setRenamingFor] = useState<string>();
  /** The title field holds an emoji: the cards cannot print it, so Bewaren keeps it open. */
  const [emoji, setEmoji] = useState(false);
  const renaming = renamingFor === routine.routineId;
  const pencil = useRef<HTMLButtonElement>(null);
  const saving = routine.save === 'saving';
  const close = () => {
    setRenamingFor(undefined);
    setEmoji(false);
    pencil.current?.focus();
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const field = event.currentTarget.elements.namedItem('title') as HTMLInputElement | null;
    const title = (field?.value ?? '').normalize('NFC').trim();
    if (title === '') return;
    if (hasEmoji(title)) {
      setEmoji(true);
      return;
    }
    if (title !== routine.title) routine.onRename?.(title);
    close();
  };
  let status = null;
  if (routine.save === 'saving') status = <FormattedMessage id="routines.steps.saving" />;
  if (routine.save === 'saved') status = <FormattedMessage id="topbar.saved" />;
  return (
    <div className="min-w-0 flex-1 py-1">
      <div className="flex min-w-0 items-center gap-1">
        <p className="m-0 min-w-0 truncate font-semibold">
          <FormattedMessage
            id="topbar.routine"
            values={{ nickname: <bdi>{routine.nickname}</bdi>, title: <bdi>{routine.title}</bdi> }}
          />
        </p>
        {routine.onRename ? (
          <Button
            ref={pencil}
            type="button"
            variant="ghost"
            className="size-12 shrink-0 p-0"
            aria-label={intl.formatMessage({ id: 'routines.steps.renameTitle' })}
            aria-expanded={renaming}
            aria-controls={renaming ? 'routine-title-form' : undefined}
            onClick={() => {
              if (renaming) return close();
              // A hint left from a field closed by a routine switch must not show here.
              setEmoji(false);
              setRenamingFor(routine.routineId);
            }}
          >
            <Pencil aria-hidden="true" className="size-5" />
          </Button>
        ) : null}
      </div>
      {renaming ? (
        <form
          key={routine.routineId}
          id="routine-title-form"
          className="m-0 grid gap-2 py-2"
          onSubmit={submit}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              close();
            }
          }}
        >
          <Label htmlFor="routine-title-field">
            <FormattedMessage id="routines.steps.titleField" />
          </Label>
          <div className="flex flex-wrap gap-2">
            <Input
              ref={focusField}
              id="routine-title-field"
              name="title"
              defaultValue={routine.title}
              required
              dir="auto"
              className="flex-1 basis-48"
              aria-invalid={emoji || undefined}
              aria-describedby={emoji ? 'routine-title-emoji' : undefined}
              onInput={(event) => setEmoji(hasEmoji(event.currentTarget.value))}
            />
            <Button type="submit" aria-disabled={saving}>
              <FormattedMessage id="routines.steps.save" />
            </Button>
            <Button type="button" variant="secondary" onClick={close}>
              <FormattedMessage id="routines.steps.cancelTitle" />
            </Button>
          </div>
          {emoji ? (
            <p id="routine-title-emoji" className="m-0 text-sm text-danger">
              <FormattedMessage id="routines.steps.noEmoji" />
            </p>
          ) : null}
        </form>
      ) : null}
      <p role="status" className="m-0 text-sm text-muted">
        {status}
      </p>
      {routine.titleFlagged ? (
        <p className="m-0 text-sm text-unsure-ink">
          <FormattedMessage id="routines.steps.titleFlagged" />
        </p>
      ) : null}
    </div>
  );
}

/** The slim bar on every screen: the routine (when in one) at the start, the ☰ menu at the end. */
export function TopBar({ session, onLogout, routine }: TopBarProps) {
  const intl = useIntl();
  return (
    <header className="flex min-h-14 w-full items-center gap-2 self-stretch border-b border-line bg-surface ps-4 pe-1 font-sans text-ink">
      {routine ? <RoutineInfo routine={routine} /> : <div className="flex-1" />}
      {/* Not modal: a modal menu hides the page with aria-hidden while it stays focusable
          (axe aria-hidden-focus). Focus still moves into the menu and Escape returns it. */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            className="size-12 p-0"
            aria-label={intl.formatMessage({ id: 'topbar.menu' })}
          >
            <Menu aria-hidden="true" className="size-6" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={8}>
          {menuEntries(session).map((entry) =>
            'href' in entry ? (
              <DropdownMenuItem key={entry.id} asChild>
                {/* A router link: no page load, so `/` opens a fresh type screen in place. */}
                <Link to={entry.href}>
                  <FormattedMessage id={entry.id} />
                </Link>
              </DropdownMenuItem>
            ) : (
              <Fragment key={entry.id}>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={onLogout}>
                  <FormattedMessage id={entry.id} />
                </DropdownMenuItem>
              </Fragment>
            ),
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
