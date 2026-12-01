import { describe, expect, it } from 'vitest';
import { parseRenderArgs } from './render-args.js';

describe('parseRenderArgs', () => {
  it('reads the routine path, --out and --rebind', () => {
    expect(parseRenderArgs(['examples/a.routine.json', '--out', 'out.pdf', '--rebind'])).toEqual({
      routine: 'examples/a.routine.json',
      out: 'out.pdf',
      rebind: true,
    });
  });

  it('defaults --out to the routine name with .pdf and rebind to off', () => {
    expect(parseRenderArgs(['x/ochtend.routine.json'])).toEqual({
      routine: 'x/ochtend.routine.json',
      out: 'ochtend.pdf',
      rebind: false,
    });
  });

  it('reads --symbol-source, the local bundle of a development set without a bundle in the repo', () => {
    expect(parseRenderArgs(['a.json', '--symbol-source', '/bundles/nl'])).toEqual({
      routine: 'a.json',
      out: 'a.pdf',
      rebind: false,
      symbolSource: '/bundles/nl',
    });
    expect(() => parseRenderArgs(['a.json', '--symbol-source'])).toThrow(/--symbol-source/);
  });

  it('reads --profile, so the CI placeholder set (test) renders without a local bundle', () => {
    expect(parseRenderArgs(['a.json', '--profile', 'test']).profile).toBe('test');
    expect(parseRenderArgs(['a.json']).profile).toBeUndefined();
    expect(() => parseRenderArgs(['a.json', '--profile'])).toThrow(/--profile/);
  });

  it('skips the -- separator pnpm passes through', () => {
    expect(parseRenderArgs(['--', 'a.json']).routine).toBe('a.json');
  });

  it('refuses a missing routine, a missing --out value and unknown flags', () => {
    expect(() => parseRenderArgs([])).toThrow(/usage/);
    expect(() => parseRenderArgs(['a.json', '--out'])).toThrow(/--out/);
    expect(() => parseRenderArgs(['a.json', '--fast'])).toThrow(/--fast/);
  });
});
