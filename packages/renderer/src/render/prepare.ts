// What every template needs from a routine before it plans pages (PDF-02): the export
// refusal for unresolved steps, the template version, image files (in the colour mode
// asked, colour.ts), printable labels and
// times, credit lines per set of steps, the footer band, the glyph check and the date.
// Each template planner (strip.ts, row.ts, cut-out.ts, now-next.ts) builds on this.
import { createHash } from 'node:crypto';
import { createTranslator, resolveLocaleFormats, type MessageId } from '@picto/i18n';
import type { Routine, Step } from '@picto/schema';
import type { SetSymbolRef, SymbolLibrary } from '@picto/symbols';
import type { RenderAssets } from './assets.js';
import { formatClockTime } from './clock.js';
import { symbolImage } from './colour.js';
import { DONE_AREA_STEP_ID, DONE_AREA_SVG } from './done-area.js';
import {
  BwNotAllowedError,
  MissingGlyphsError,
  RenderError,
  UnresolvedStepsError,
} from './errors.js';
import { missingCodePoints, textWidthMm, wrappedLines } from './glyphs.js';
import { SAFE_MARGIN_MM, paperSizeMm, type PaperSize } from './paper.js';
import { templateFor, type TemplateChoice } from './templates.js';
import type { RenderWarning } from './warnings.js';

/** Used when a routine carries no date, so the PDF never takes the wall clock. */
export const FALLBACK_TIMESTAMP = '2026-01-01T00:00:00Z';

/** Safe margin (PDF-05 starting value) and footer band (PDF-03), shared by all templates. */
export const FOOTER = {
  marginMm: SAFE_MARGIN_MM,
  /** Footer band: padding plus 3 mm per 7 pt line; credits left, app line right. */
  footerPadMm: 2,
  footerLineMm: 3,
  footerSizePt: 7,
  footerGapMm: 4,
} as const;

export interface DateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export interface ModelDeps {
  symbols: SymbolLibrary;
  assets: RenderAssets;
}

export interface BuiltModel<M> {
  model: M;
  /** Template path inside the renderer package. */
  mainPath: string;
  /** Image files by Typst path. */
  files: Map<string, Uint8Array>;
  /** PDF creation date, seconds since the epoch. */
  creationTimestamp: number;
}

/** One step as every template sees it. */
export interface PreparedStep {
  stepId: string;
  label: string | null;
  time: string | null;
  doneBox: boolean;
  locationCopy: boolean;
  /** Typst path of the image, `/assets/<sha256>.<ext>`. */
  image: string;
  /** Set symbol of the step; photos have none and add no credit. */
  ref: SetSymbolRef | undefined;
}

export interface Prepared {
  template: TemplateChoice;
  options: NonNullable<Routine['layout']['options']>;
  showLabels: boolean;
  steps: PreparedStep[];
  files: Map<string, Uint8Array>;
  /** Found while preparing (photos in bw); the renderer adds label warnings after Typst. */
  warnings: RenderWarning[];
  paper: PaperSize;
  title: string;
  lang: string;
  region: string | null;
  dir: 'ltr' | 'rtl';
  appLine: string;
  date: DateParts;
  creationTimestamp: number;
  /** Translated message, for template text such as the now/next headings. */
  message(id: MessageId): string;
  /** One line per distinct formatted credit of `refs`, in first-use order (S07-7). */
  credits(refs: SetSymbolRef[]): Promise<string[]>;
  /**
   * Footer band height for the most credit lines any page can need: all credits of the
   * routine, each wrapped at the width it gets next to the app line.
   */
  footerMm(contentWidthMm: number): Promise<number>;
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function dateParts(iso: string): { parts: DateParts; seconds: number } {
  const ms = Date.parse(iso);
  const d = new Date(ms);
  return {
    parts: {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      second: d.getUTCSeconds(),
    },
    seconds: Math.floor(ms / 1000),
  };
}

/**
 * NFC, with tabs, line breaks, the line and paragraph separators (\p{Zl}, \p{Zp}) and every
 * other control character (\p{Cc}, which includes NEL) as plain spaces: the font has no
 * glyph for them.
 */
export const printable = (text: string) =>
  text.normalize('NFC').replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ');

const setRef = (step: Step): SetSymbolRef | undefined =>
  step.symbol.kind === 'set'
    ? {
        setId: step.symbol.setId,
        setVersion: step.symbol.setVersion,
        symbolId: step.symbol.symbolId,
      }
    : undefined;

/** Refs of the set symbols among `steps`, in order. */
export const refsOf = (steps: readonly { ref: SetSymbolRef | undefined }[]) =>
  steps.flatMap((s) => s.ref ?? []);

/** Refuses text the embedded fonts cannot print (S15-2), naming code points only. */
export function checkGlyphs(printed: readonly string[]): void {
  const missing = missingCodePoints(printed);
  if (missing.length > 0) throw new MissingGlyphsError(missing);
}

export async function prepareRoutine(routine: Routine, deps: ModelDeps): Promise<Prepared> {
  const unresolved = routine.steps.filter((s) => s.symbol.kind === 'unresolved').map((s) => s.id);
  if (unresolved.length > 0) throw new UnresolvedStepsError(unresolved);
  const template = templateFor(routine.layout);
  const t = createTranslator(routine.locale);
  const options = routine.layout.options ?? {};
  const showTimes = options.showTimes ?? true;
  const showLabels = options.showLabels ?? true;

  // Images: one file per distinct content, named by hash, so the same symbol twice is one file.
  const files = new Map<string, Uint8Array>();
  const addFile = (bytes: Uint8Array, ext: string) => {
    const path = `/assets/${sha256(bytes)}.${ext}`;
    files.set(path, bytes);
    return path;
  };
  const colourMode = options.colourMode ?? 'colour';
  const images: string[] = [];
  const warnings: RenderWarning[] = [];
  // Sets that cannot print in black and white; all are named before refusing.
  const noBw = new Set<string>();
  for (const step of routine.steps) {
    const ref = setRef(step);
    if (ref) {
      const record = await deps.symbols.get(ref);
      const bytes = await deps.assets.symbolAsset(record.asset.path);
      if (sha256(bytes) !== record.asset.sha256) {
        throw new RenderError('asset-checksum', `Asset of ${ref.setId}/${ref.symbolId} changed`);
      }
      const image = await symbolImage(record, bytes, colourMode, deps.assets);
      if (image) images.push(addFile(image.bytes, image.format));
      else noBw.add(ref.setId);
    } else if (step.symbol.kind === 'photo') {
      const photo = await deps.assets.photo(step.symbol.photoId);
      images.push(addFile(photo.bytes, photo.format));
      if (colourMode === 'bw') warnings.push({ code: 'photo-in-colour', stepId: step.id });
    }
  }
  if (noBw.size > 0) throw new BwNotAllowedError([...noBw].sort());

  const timeFormat = resolveLocaleFormats(routine.locale).timeFormat;
  const steps: PreparedStep[] = routine.steps.map((step, i) => ({
    stepId: step.id,
    label: showLabels ? printable(step.label) : null,
    time:
      showTimes && step.time !== undefined
        ? formatClockTime(step.time, routine.locale, timeFormat)
        : null,
    doneBox: step.doneBox ?? options.doneBox ?? false,
    locationCopy: step.locationCopy ?? false,
    image: images[i] ?? '',
    ref: setRef(step),
  }));
  // The "Klaar" card goes last. now-next shows two steps at a time and has no place for it.
  if ((options.doneArea ?? false) && template.id !== 'now-next') {
    steps.push({
      stepId: DONE_AREA_STEP_ID,
      label: showLabels ? printable(t.t('pdf.doneArea.label')) : null,
      time: null,
      doneBox: false,
      locationCopy: false,
      image: addFile(DONE_AREA_SVG, 'svg'),
      ref: undefined,
    });
  }

  const appLine = t.t('pdf.footer.app');
  const credits = async (refs: SetSymbolRef[]) => {
    if (refs.length === 0) return [];
    const lines = await deps.symbols.attribution(refs);
    return [
      ...new Set(lines.map((l) => t.t('pdf.footer.credit', { text: l.text, licence: l.licence }))),
    ];
  };
  const footerMm = async (contentWidthMm: number) => {
    const creditWidthMm =
      contentWidthMm - textWidthMm(appLine, FOOTER.footerSizePt) - FOOTER.footerGapMm;
    const creditLines = (await credits(refsOf(steps))).reduce(
      (sum, credit) => sum + wrappedLines(credit, FOOTER.footerSizePt, creditWidthMm),
      0,
    );
    return FOOTER.footerPadMm + FOOTER.footerLineMm * Math.max(1, creditLines);
  };

  const locale = new Intl.Locale(routine.locale);
  const { parts, seconds } = dateParts(
    routine.updatedAt ?? routine.createdAt ?? FALLBACK_TIMESTAMP,
  );
  return {
    template,
    options,
    showLabels,
    steps,
    files,
    warnings,
    paper: paperSizeMm(routine.layout.paper),
    title: printable(routine.title),
    lang: locale.language,
    region: locale.region ?? null,
    dir: routine.layout.direction ?? 'ltr',
    appLine,
    date: parts,
    creationTimestamp: seconds,
    message: (id) => t.t(id),
    credits,
    footerMm,
  };
}

/** Splits `items` into pages of at most `perPage`, in order. */
export function paginate<T>(items: readonly T[], perPage: number): T[][] {
  if (!Number.isInteger(perPage) || perPage < 1) {
    throw new RangeError(`perPage must be a whole number from 1, got ${perPage}`);
  }
  const pages: T[][] = [];
  for (let start = 0; start < items.length; start += perPage) {
    pages.push(items.slice(start, start + perPage));
  }
  return pages;
}
