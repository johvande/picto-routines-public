// vertical-strip planner (S-16). Pagination, credits per page and the footer band happen
// here, in plain data; the Typst template only draws what it is given.
import { FONT_STACK } from '../fonts/manifest.js';
import { RenderError } from './errors.js';
import { SAFE_MARGIN_MM, type PaperSize } from './paper.js';
import {
  checkGlyphs,
  paginate,
  refsOf,
  type BuiltModel,
  type DateParts,
  type Prepared,
} from './prepare.js';

/**
 * Vertical-strip geometry in millimetres. Starting values from template-spec.md: 10 mm
 * safe margin (PDF-05), 30 mm symbols (A11Y-03), 3 to 10 cards per page.
 */
export const STRIP = {
  marginMm: SAFE_MARGIN_MM,
  titleMm: 10,
  titleGapMm: 2,
  rowMm: 34,
  gapMm: 3,
  /** Row columns: time, card, done box, with a gutter between them. */
  timeColMm: 20,
  doneColMm: 14,
  colGapMm: 3,
  /** Card: inset, symbol, gutter, and the narrowest label column that still reads. */
  cardInsetMm: 2,
  symbolMm: 30,
  labelGapMm: 5,
  minLabelMm: 30,
  /** Footer band: padding plus 3 mm per 7 pt line (PDF-03); credits left, app line right. */
  footerPadMm: 2,
  footerLineMm: 3,
  footerSizePt: 7,
  footerGapMm: 4,
  minCardsPerPage: 3,
  maxCardsPerPage: 10,
} as const;

export interface StripRow {
  stepId: string;
  label: string | null;
  time: string | null;
  doneBox: boolean;
  /** Typst path of the image, `/assets/<sha256>.<ext>`. */
  image: string;
}

export interface StripPage {
  rows: StripRow[];
  /** One line per distinct credit of the symbols on this page (PDF-03, PIC-07). */
  credits: string[];
}

export interface VerticalStripModel {
  template: 'vertical-strip';
  templateVersion: string;
  title: string;
  lang: string;
  region: string | null;
  dir: 'ltr' | 'rtl';
  fonts: readonly string[];
  paper: PaperSize;
  geometry: typeof STRIP;
  footerMm: number;
  columns: { time: boolean; done: boolean };
  cutLines: boolean;
  appLine: string;
  date: DateParts;
  pages: StripPage[];
}

function cardsPerPage(paper: PaperSize, footerMm: number): number {
  const content = paper.heightMm - 2 * STRIP.marginMm - footerMm - STRIP.titleMm - STRIP.titleGapMm;
  const fit = Math.floor((content + STRIP.gapMm) / (STRIP.rowMm + STRIP.gapMm));
  if (fit < STRIP.minCardsPerPage) {
    throw new RenderError('paper-too-small', `Paper fits ${fit} cards, the strip needs 3`);
  }
  return Math.min(fit, STRIP.maxCardsPerPage);
}

/** Refuses paper too narrow for the row: time, card with symbol and label, done box. */
function checkWidth(
  contentWidthMm: number,
  columns: { time: boolean; done: boolean },
  labels: boolean,
): void {
  const card =
    2 * STRIP.cardInsetMm + STRIP.symbolMm + (labels ? STRIP.labelGapMm + STRIP.minLabelMm : 0);
  const needed =
    card +
    (columns.time ? STRIP.timeColMm + STRIP.colGapMm : 0) +
    (columns.done ? STRIP.doneColMm + STRIP.colGapMm : 0);
  if (contentWidthMm < needed) {
    throw new RenderError(
      'paper-too-small',
      `Paper leaves ${contentWidthMm} mm, a row needs ${needed} mm`,
    );
  }
}

export async function buildStripModel(p: Prepared): Promise<BuiltModel<VerticalStripModel>> {
  const rows: StripRow[] = p.steps.map((s) => ({
    stepId: s.stepId,
    label: s.label,
    time: s.time,
    doneBox: s.doneBox,
    image: s.image,
  }));
  const columns = {
    time: rows.some((r) => r.time !== null),
    done: rows.some((r) => r.doneBox),
  };
  const contentWidthMm = p.paper.widthMm - 2 * STRIP.marginMm;
  checkWidth(contentWidthMm, columns, p.showLabels);
  const footerMm = await p.footerMm(contentWidthMm);
  const perPage = cardsPerPage(p.paper, footerMm);

  const pages: StripPage[] = [];
  for (const [i, pageRows] of paginate(rows, perPage).entries()) {
    const pageSteps = p.steps.slice(i * perPage, i * perPage + perPage);
    pages.push({ rows: pageRows, credits: await p.credits(refsOf(pageSteps)) });
  }

  checkGlyphs([
    p.title,
    p.appLine,
    ...rows.flatMap((r) => [r.label ?? '', r.time ?? '']),
    ...pages.flatMap((pg) => pg.credits),
  ]);

  return {
    mainPath: p.template.mainPath,
    files: p.files,
    creationTimestamp: p.creationTimestamp,
    model: {
      template: 'vertical-strip',
      templateVersion: p.template.version,
      title: p.title,
      lang: p.lang,
      region: p.region,
      dir: p.dir,
      fonts: FONT_STACK,
      paper: p.paper,
      geometry: STRIP,
      footerMm,
      columns,
      // Schema default (routine.schema.json); Ajv runs without useDefaults.
      cutLines: p.options.cutLines ?? true,
      appLine: p.appLine,
      date: p.date,
      pages,
    },
  };
}
