// Locale formats from CLDR with user override (I18N-05).
// Data comes from the pinned `cldr-core` supplemental files, not from the
// runtime's Intl data, so web, api and renderer get the same answer.
import likelySubtagsJson from 'cldr-core/supplemental/likelySubtags.json' with { type: 'json' };
import measurementDataJson from 'cldr-core/supplemental/measurementData.json' with { type: 'json' };
import timeDataJson from 'cldr-core/supplemental/timeData.json' with { type: 'json' };
import weekDataJson from 'cldr-core/supplemental/weekData.json' with { type: 'json' };

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export type TimeFormat = '24h' | '12h';

/** Default paper sizes a locale can produce. The renderer also supports A5 and custom sizes. */
export type DefaultPaperSize = 'A4' | 'Letter';

export interface LocaleFormats {
  readonly timeFormat: TimeFormat;
  readonly weekStart: Weekday;
  readonly paperSize: DefaultPaperSize;
}

/** Parent overrides; any field left out falls back to the CLDR default. */
export type LocaleFormatOverrides = Partial<LocaleFormats>;

const WORLD = '001';

const likelySubtags: Readonly<Record<string, string>> =
  likelySubtagsJson.supplemental.likelySubtags;
const paperSizes: Readonly<Record<string, string>> =
  measurementDataJson.supplemental.measurementData.paperSize;
const firstDays: Readonly<Record<string, string>> = weekDataJson.supplemental.weekData.firstDay;
const timeData: Readonly<Record<string, { readonly _preferred: string }>> =
  timeDataJson.supplemental.timeData;

/** Region for a tag: explicit region first, else the CLDR likely region, else world. */
function regionOf(locale: Intl.Locale): string {
  if (locale.region) return locale.region;
  const likely = likelySubtags[locale.language];
  if (likely) {
    const region = new Intl.Locale(likely).region;
    if (region) return region;
  }
  return WORLD;
}

function isWeekday(value: string | undefined): value is Weekday {
  return value !== undefined && (WEEKDAYS as readonly string[]).includes(value);
}

function cldrTimeFormat(language: string, region: string): TimeFormat {
  const entry = timeData[`${language}-${region}`] ?? timeData[region] ?? timeData[WORLD];
  // CLDR hour symbols: H and k are 24-hour, h and K are 12-hour.
  return entry?._preferred === 'h' || entry?._preferred === 'K' ? '12h' : '24h';
}

function cldrWeekStart(region: string): Weekday {
  const day = firstDays[region] ?? firstDays[WORLD];
  return isWeekday(day) ? day : 'mon';
}

function cldrPaperSize(region: string): DefaultPaperSize {
  return (paperSizes[region] ?? paperSizes[WORLD]) === 'US-Letter' ? 'Letter' : 'A4';
}

/** CLDR defaults for a BCP 47 locale tag. Throws a RangeError on an invalid tag. */
export function cldrLocaleFormats(localeTag: string): LocaleFormats {
  const locale = new Intl.Locale(localeTag);
  const region = regionOf(locale);
  return {
    timeFormat: cldrTimeFormat(locale.language, region),
    weekStart: cldrWeekStart(region),
    paperSize: cldrPaperSize(region),
  };
}

/** Effective formats: CLDR defaults for the locale with the parent's overrides on top. */
export function resolveLocaleFormats(
  localeTag: string,
  overrides: LocaleFormatOverrides = {},
): LocaleFormats {
  const defaults = cldrLocaleFormats(localeTag);
  return {
    timeFormat: overrides.timeFormat ?? defaults.timeFormat,
    weekStart: overrides.weekStart ?? defaults.weekStart,
    paperSize: overrides.paperSize ?? defaults.paperSize,
  };
}

/**
 * The paper a new routine starts on and the layout picker marks as the default (S-24): the
 * locale's paper size (or the parent's override), portrait. Same shape as a preset `paper` in
 * routine.schema.json.
 */
export function localeDefaultPaper(
  localeTag: string,
  overrides: LocaleFormatOverrides = {},
): { size: DefaultPaperSize; orientation: 'portrait' } {
  return { size: resolveLocaleFormats(localeTag, overrides).paperSize, orientation: 'portrait' };
}
