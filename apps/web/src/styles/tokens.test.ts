import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string): string => readFileSync(new URL(name, import.meta.url), 'utf8');

describe('design tokens', () => {
  it('defines every design token with the spec value', () => {
    const css = read('./tokens.css');
    for (const token of [
      '--color-page: #f3f5f7',
      '--color-surface: #ffffff',
      '--color-ink: #111827',
      '--color-muted: #6b7280',
      '--color-line: #e5e7eb',
      '--color-line-strong: #858d99',
      '--color-accent: #0f766e',
      '--color-accent-ink: #ffffff',
      '--color-accent-soft: #e6f2f1',
      '--color-unsure-soft: #fff8eb',
      '--color-unsure-ink: #b45309',
      '--color-danger: #b42318',
    ]) {
      expect(css).toContain(token);
    }
  });

  it('loads Tailwind theme and utilities but not preflight', () => {
    const css = read('./tokens.css');
    expect(css).toContain('tailwindcss/theme.css');
    expect(css).toContain('tailwindcss/utilities.css');
    expect(css).not.toContain("@import 'tailwindcss';");
    expect(css).not.toContain('@import "tailwindcss";');
    expect(css).not.toContain('preflight');
  });

  it('bundles Inter and imports the tokens from the entry', () => {
    const main = read('../main.tsx');
    expect(main).toContain("import '@fontsource-variable/inter'");
    expect(main).toContain("import './styles/tokens.css'");
  });

  it('maps the shadcn input border to line-strong, at least 3:1 on surface and page (WCAG 1.4.11)', () => {
    const css = read('./tokens.css');
    expect(css).toContain('--color-input: var(--color-line-strong)');
    expect(contrast('#858d99', '#ffffff')).toBeGreaterThanOrEqual(3);
    expect(contrast('#858d99', '#f3f5f7')).toBeGreaterThanOrEqual(3);
  });

  // A `shadcn add` may write `@layer base {…}` or `:root`/`.dark` colour blocks. A layer not
  // named in the `@layer` statement lands above utilities; oklch vars would replace ours.
  it('declares only the layers legacy, theme and utilities, and no :root or .dark block', () => {
    const css = read('./tokens.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const names = layerNames(css);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => !['legacy', 'theme', 'utilities'].includes(n))).toEqual([]);
    expect(css).toMatch(/@layer legacy, theme, utilities;/);
    expect(css).not.toMatch(/(?:^|[\s,}]):root\b/);
    expect(css).not.toMatch(/(?:^|[\s,}])\.dark\b/);
  });

  it('points the shadcn CLI at a scratch file, so it cannot rewrite tokens.css', () => {
    const config = JSON.parse(read('../../components.json')) as { tailwind: { css: string } };
    expect(config.tailwind.css).toBe('src/styles/shadcn-scratch.css');
    expect(
      read('./shadcn-scratch.css')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .trim(),
    ).toBe('');
    for (const entry of ['../main.tsx', './tokens.css']) {
      expect(read(entry)).not.toContain('shadcn-scratch');
    }
  });

  it('finds the layer names a shadcn add would write', () => {
    expect(layerNames('@layer base { * { border-color: red; } }')).toEqual(['base']);
    expect(layerNames("@import 'x.css' layer(components);")).toEqual(['components']);
  });
});

/** Every layer name a stylesheet declares, opens or imports into. */
function layerNames(css: string): string[] {
  return [
    ...[...css.matchAll(/@layer\s+([^{;]+)[{;]/g)].flatMap((m) => m[1]!.split(',')),
    ...[...css.matchAll(/layer\(([^)]+)\)/g)].map((m) => m[1]!),
  ].map((n) => n.trim());
}

/** WCAG 2 contrast ratio of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}
