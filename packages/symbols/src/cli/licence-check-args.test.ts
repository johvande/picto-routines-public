import { describe, expect, it } from 'vitest';
import { parseLicenceCheckArgs } from './licence-check-args.js';

describe('parseLicenceCheckArgs', () => {
  it('takes the profile from --profile, also as --profile=value', () => {
    expect(parseLicenceCheckArgs(['--profile', 'production'], {})).toEqual({
      profile: 'production',
    });
    expect(parseLicenceCheckArgs(['--', '--profile=staging'], {})).toEqual({ profile: 'staging' });
  });

  it('falls back to PICTO_ENV, then to development', () => {
    expect(parseLicenceCheckArgs([], { PICTO_ENV: ' production ' })).toEqual({
      profile: 'production',
    });
    expect(parseLicenceCheckArgs([], {})).toEqual({ profile: 'development' });
    expect(parseLicenceCheckArgs(['--profile', 'test'], { PICTO_ENV: 'production' })).toEqual({
      profile: 'test',
    });
  });

  it('rejects unknown options and a missing value', () => {
    expect(() => parseLicenceCheckArgs(['--release'], {})).toThrow(/unknown option --release/);
    expect(() => parseLicenceCheckArgs(['--profile'], {})).toThrow(/needs a value/);
  });
});
