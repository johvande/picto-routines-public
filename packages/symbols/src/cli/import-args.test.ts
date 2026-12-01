import { describe, expect, it } from 'vitest';
import { parseImportArgs } from './import-args.js';

describe('parseImportArgs', () => {
  it('reads set, version and optional source and report dir', () => {
    expect(parseImportArgs(['--set', 'a-set', '--version', '1.0.0'])).toEqual({
      setId: 'a-set',
      version: '1.0.0',
    });
    expect(
      parseImportArgs([
        '--set=a-set',
        '--version=2',
        '--source',
        '/tmp/b',
        '--report-dir',
        '/tmp/r',
      ]),
    ).toEqual({ setId: 'a-set', version: '2', source: '/tmp/b', reportDir: '/tmp/r' });
  });

  it('ignores the -- separator that pnpm may pass on', () => {
    expect(parseImportArgs(['--', '--set', 'a', '--version', '1'])).toEqual({
      setId: 'a',
      version: '1',
    });
  });

  it('rejects missing or unknown options', () => {
    expect(() => parseImportArgs(['--set', 'a'])).toThrow(/--version/);
    expect(() => parseImportArgs(['--version', '1'])).toThrow(/--set/);
    expect(() => parseImportArgs(['--set', 'a', '--version', '1', '--force'])).toThrow(/--force/);
    expect(() => parseImportArgs(['--set'])).toThrow(/--set/);
  });
});
