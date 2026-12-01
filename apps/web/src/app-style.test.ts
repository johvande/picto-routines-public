import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('app.css', () => {
  const css = readFileSync(new URL('./app.css', import.meta.url), 'utf8');
  const main = readFileSync(new URL('./main.tsx', import.meta.url), 'utf8');

  it('is imported by the app entry, so the production bundle includes it', () => {
    expect(main).toContain("import './app.css'");
  });

  it('sets a system sans, a centered column, and 48px targets', () => {
    expect(css).toContain('system-ui');
    expect(css).toContain('inline-size: min(100%, 40rem)');
    expect(css).toContain('margin-inline: auto');
    expect(css).toContain('min-block-size: 3rem');
    expect(css).toMatch(/form,\s*p:has\(> label\)/);
    expect(css).toContain("p:has(> input[type='checkbox'])");
  });
});
