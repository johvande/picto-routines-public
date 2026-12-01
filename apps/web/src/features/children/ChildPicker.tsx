import { ChevronDown, Plus } from 'lucide-react';
import { FormattedMessage } from 'react-intl';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { Child } from './children-api';

interface ChildPickerProps {
  children: readonly Child[];
  childId: string;
  /** While the cards are made: the child cannot change under the running draft. */
  disabled?: boolean;
  /** Focus moves to the pill when it appears (the add-child form it replaced was cancelled). */
  focus?: boolean;
  /** Another child was picked (never called for the child already selected). */
  onChange: (childId: string) => void;
  onAddChild: () => void;
}

/** Ref callback that moves keyboard and screen reader focus to the element. */
const focusElement = (element: HTMLElement | null) => element?.focus();

/**
 * "For: Lukas ▾" (design 6.1): a pill that opens a menu of the parent's children, with
 * "Add child" after them. Nicknames sit in <bdi>.
 */
export function ChildPicker({
  children,
  childId,
  disabled,
  focus,
  onChange,
  onAddChild,
}: ChildPickerProps) {
  const selected = children.find((c) => c.id === childId);
  return (
    // Not modal, like the top bar's menu: a modal menu hides the page with aria-hidden while
    // it stays focusable (axe aria-hidden-focus).
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <Button
          ref={focus ? focusElement : undefined}
          variant="secondary"
          className="self-start border-line-strong"
        >
          <span className="min-w-0 truncate">
            <FormattedMessage
              id="type.forChild"
              values={{ nickname: <bdi>{selected?.nickname ?? ''}</bdi> }}
            />
          </span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" collisionPadding={8}>
        <DropdownMenuRadioGroup
          value={childId}
          onValueChange={(id) => {
            if (id !== childId) onChange(id);
          }}
        >
          {children.map((c) => (
            <DropdownMenuRadioItem key={c.id} value={c.id}>
              <bdi>{c.nickname}</bdi>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onAddChild}>
          <Plus aria-hidden="true" />
          <FormattedMessage id="type.addChild" />
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
