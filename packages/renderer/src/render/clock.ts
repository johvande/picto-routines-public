// Clock times as printed (I18N-05). Patterns and day periods come from the pinned
// cldr-dates-full package, not from the runtime's Intl data: the Node ICU version must not
// change a golden PDF (QA-04), the same reason @picto/i18n pins cldr-core.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { TimeFormat } from '@picto/i18n';

const require = createRequire(import.meta.url);

interface ClockData {
  /** CLDR availableFormats `Hm` (24-hour) and `hm` (12-hour) patterns. */
  Hm: string;
  hm: string;
  am: string;
  pm: string;
}

const cache = new Map<string, ClockData | null>();

function readClockData(tag: string): ClockData | null {
  if (cache.has(tag)) return cache.get(tag) ?? null;
  let data: ClockData | null = null;
  try {
    const file = require.resolve(`cldr-dates-full/main/${tag}/ca-gregorian.json`);
    const json: unknown = JSON.parse(readFileSync(file, 'utf8'));
    const g = (json as { main: Record<string, { dates: { calendars: { gregorian: Gregorian } } }> })
      .main[tag]?.dates.calendars.gregorian;
    if (g) {
      const formats = g.dateTimeFormats.availableFormats;
      const periods = g.dayPeriods.format.abbreviated;
      data = { Hm: formats.Hm, hm: formats.hm, am: periods.am, pm: periods.pm };
    }
  } catch {
    data = null;
  }
  cache.set(tag, data);
  return data;
}

interface Gregorian {
  dateTimeFormats: { availableFormats: { Hm: string; hm: string } };
  dayPeriods: { format: { abbreviated: { am: string; pm: string } } };
}

/** Full tag, then language-region, then language. Tags come from Intl.Locale, never raw. */
function clockData(locale: string): ClockData | null {
  let parsed: Intl.Locale;
  try {
    parsed = new Intl.Locale(locale);
  } catch {
    return null;
  }
  const candidates = [
    parsed.baseName,
    parsed.region ? `${parsed.language}-${parsed.region}` : undefined,
    parsed.language,
  ];
  for (const tag of new Set(candidates)) {
    if (tag === undefined) continue;
    const data = readClockData(tag);
    if (data) return data;
  }
  return null;
}

/** Fills a CLDR time pattern: h, hh, H, HH, K, k, m, mm, a and 'quoted' literals. */
function fill(pattern: string, hours: number, minutes: number, data: ClockData): string {
  let out = '';
  for (let i = 0; i < pattern.length;) {
    const ch = pattern[i] ?? '';
    if (ch === "'") {
      const end = pattern.indexOf("'", i + 1);
      const literal = end === -1 ? pattern.slice(i + 1) : pattern.slice(i + 1, end);
      out += literal === '' ? "'" : literal;
      i = end === -1 ? pattern.length : end + 1;
      continue;
    }
    let run = 1;
    while (pattern[i + run] === ch) run += 1;
    const pad = (n: number) => String(n).padStart(run, '0');
    switch (ch) {
      case 'H':
        out += pad(hours);
        break;
      case 'h':
        out += pad(hours % 12 === 0 ? 12 : hours % 12);
        break;
      case 'K':
        out += pad(hours % 12);
        break;
      case 'k':
        out += pad(hours === 0 ? 24 : hours);
        break;
      case 'm':
        out += pad(minutes);
        break;
      case 'a':
        out += hours < 12 ? data.am : data.pm;
        break;
      default:
        out += ch.repeat(run);
    }
    i += run;
  }
  return out;
}

/** `HH:MM` from the routine in the locale's 24 or 12 hour pattern. Unknown locale: as written. */
export function formatClockTime(time: string, locale: string, format: TimeFormat): string {
  const data = clockData(locale);
  const [hours, minutes] = time.split(':').map(Number);
  if (!data || hours === undefined || minutes === undefined) return time;
  return fill(format === '24h' ? data.Hm : data.hm, hours, minutes, data);
}
