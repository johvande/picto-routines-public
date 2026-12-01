import { describe, expect, it } from 'vitest';
import { formatClockTime } from './clock.js';

describe('formatClockTime (pinned CLDR 49, not the runtime ICU)', () => {
  it('keeps 24-hour locales in their own pattern', () => {
    expect(formatClockTime('07:05', 'nl-BE', '24h')).toBe('07:05');
    expect(formatClockTime('19:30', 'fi-FI', '24h')).toBe('19.30');
    expect(formatClockTime('19:30', 'bg-BG', '24h')).toBe('19:30 ч.');
  });

  // CLDR 49 puts a narrow no-break space (U+202F) before the day period in el, en and ga.
  it('uses the locale hm pattern and day periods for 12-hour style', () => {
    expect(formatClockTime('18:30', 'el-GR', '12h')).toBe('6:30 μ.μ.');
    expect(formatClockTime('07:00', 'el-GR', '12h')).toBe('7:00 π.μ.');
    expect(formatClockTime('00:15', 'en-US', '12h')).toBe('12:15 AM');
    expect(formatClockTime('12:00', 'en-US', '12h')).toBe('12:00 PM');
    expect(formatClockTime('07:00', 'nl-BE', '12h')).toBe('7:00 a.m.');
  });

  it('falls back from region to language, then to the routine time as written', () => {
    expect(formatClockTime('07:00', 'ga-IE', '12h')).toBe('7:00 r.n.');
    expect(formatClockTime('07:00', 'xx-ZZ', '24h')).toBe('07:00');
  });
});
