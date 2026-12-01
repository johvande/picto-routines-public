import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findKitColourClashes, findPhysicalClasses, findPhysicalCss } from './logical-classes';

describe('findPhysicalClasses', () => {
  const flagged = [
    'ml-2',
    'mr-4',
    'pl-1',
    'pr-6',
    '-mr-1',
    'left-0',
    'right-2',
    'text-left',
    'text-right',
    'border-l',
    'border-r-2',
    'rounded-l-md',
    'rounded-tr-lg',
    'float-left',
    'scroll-ml-2',
    'sm:pl-4',
    'hover:mr-1',
    'slide-in-from-left',
    'slide-in-from-right-2',
    'slide-out-to-left-2',
    'slide-out-to-right',
    'origin-left',
    'origin-right',
    'origin-top-left',
    'origin-top-right',
    'origin-bottom-left',
    'origin-bottom-right',
    'clear-left',
    'clear-right',
    'data-[side=left]:slide-in-from-right-2',
    'data-[side=right]:slide-in-from-left-2',
  ];

  it.each(flagged)('flags %s', (c) => {
    expect(findPhysicalClasses(`className="${c}"`)).toEqual([c]);
  });

  // Tailwind v4 writes important at the end (`text-left!`); v3 at the start (`!text-left`).
  it.each(flagged.map((c) => `${c}!`))('flags the important form %s', (c) => {
    expect(findPhysicalClasses(`className="${c}"`)).toEqual([c]);
  });

  it.each(flagged.map((c) => `!${c.slice(c.lastIndexOf(':') + 1)}`))(
    'flags the leading important form %s',
    (c) => {
      expect(findPhysicalClasses(`className="${c}"`)).toEqual([c]);
    },
  );

  it.each([
    'ms-2',
    'me-4',
    'ps-1',
    'pe-6',
    '-me-1',
    'start-0',
    'end-2',
    'text-start',
    'text-end',
    'border-s',
    'border-e-2',
    'rounded-s-md',
    'rounded-se-lg',
    'px-4',
    'mx-auto',
    'inset-x-0',
    'slide-in-from-top-2',
    'slide-in-from-bottom-2',
    'origin-top',
    'origin-center',
    'clear-both',
    'clear-start',
    'clear-end',
  ])('accepts %s', (c) => {
    expect(findPhysicalClasses(`className="${c}"`)).toEqual([]);
  });

  it.each(['ms-2!', 'text-start!', 'border-s!', 'slide-in-from-top-2!'])('accepts %s', (c) => {
    expect(findPhysicalClasses(`className="${c}"`)).toEqual([]);
  });

  it('ignores words in prose', () => {
    expect(findPhysicalClasses('// move it to the left side, then right')).toEqual([]);
  });

  it('ignores text-direction prose such as right-to-left', () => {
    expect(findPhysicalClasses('// a right-to-left or left-to-right label')).toEqual([]);
  });
});

describe('findPhysicalCss', () => {
  it.each([
    'margin-left: 1px',
    'padding-right:0',
    'left: 0',
    'text-align: right',
    'border-left: 1px solid',
  ])('flags %s', (decl) => {
    expect(findPhysicalCss(`.a { ${decl}; }`)).toHaveLength(1);
  });

  it.each(['margin-inline-start: 1px', 'inset-inline-end: 0'])('accepts %s', (decl) => {
    expect(findPhysicalCss(`.a { ${decl}; }`)).toEqual([]);
  });
});

// Two shadcn/ui colour names mean something else in our tokens (tokens.css): `muted` is our
// grey text, `accent` our teal. Stock kit code with them would look wrong.
describe('findKitColourClashes', () => {
  it.each([
    ['x.tsx', 'bg-muted'],
    ['x.tsx', 'bg-muted/50'],
    ['x.tsx', 'hover:bg-muted'],
    ['x.tsx', 'bg-muted!'],
    ['components/ui/menu.tsx', 'hover:bg-accent'],
    ['components/ui/menu.tsx', 'focus:bg-accent'],
    ['components/ui/menu.tsx', 'focus-visible:bg-accent'],
    ['components/ui/menu.tsx', 'data-[state=open]:bg-accent'],
    ['components/ui/menu.tsx', 'data-[highlighted]:bg-accent!'],
    ['components/ui/menu.tsx', 'dark:hover:bg-accent'],
  ])('flags %s: %s', (file, c) => {
    expect(findKitColourClashes(file, `className="${c}"`)).toEqual([c]);
  });

  it.each([
    ['x.tsx', 'text-muted'],
    ['x.tsx', 'text-muted-foreground'],
    ['x.tsx', 'bg-muted-foreground'],
    ['components/ui/menu.tsx', 'focus:bg-accent-soft'],
    ['components/ui/menu.tsx', 'bg-accent'],
    // The primary button darkens its teal on hover on purpose.
    ['components/ui/menu.tsx', 'hover:bg-accent/90'],
    // Outside the kit folder our own components may use the teal on hover.
    ['features/x.tsx', 'hover:bg-accent'],
  ])('accepts %s: %s', (file, c) => {
    expect(findKitColourClashes(file, `className="${c}"`)).toEqual([]);
  });
});

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return walk(path);
    return /\.(ts|tsx|css)$/.test(entry.name) ? [path] : [];
  });
}

describe('apps/web/src', () => {
  it('finds no physical classes or CSS and no kit colour clash in apps/web/src', () => {
    const srcDir = join(__dirname, '..');
    const found: string[] = [];
    for (const file of walk(srcDir)) {
      if (/\.test\./.test(file) || /styles[\\/]logical-classes\.ts$/.test(file)) continue;
      const source = readFileSync(file, 'utf8');
      const rel = relative(srcDir, file);
      for (const token of [
        ...findPhysicalClasses(source),
        ...findPhysicalCss(source),
        ...findKitColourClashes(rel, source),
      ]) {
        found.push(`${rel}: ${token}`);
      }
    }
    expect(found).toEqual([]);
  });
});
