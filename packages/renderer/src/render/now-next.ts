// now-next planner (S-17, template-spec section 2): two large cells per page, "now" and
// "next". Page i shows step i as now and step i + 1 as next, so the pages can be shown one
// after another through the routine. Cell sizes, headings and credits per page are decided
// here; the Typst template only draws.
import { FONT_STACK } from '../fonts/manifest.js';
import { RenderError } from './errors.js';
import type { PaperSize } from './paper.js';
import {
  FOOTER,
  checkGlyphs,
  refsOf,
  type BuiltModel,
  type DateParts,
  type Prepared,
  type PreparedStep,
} from './prepare.js';

/**
 * Now/next geometry in millimetres (Claude's starting values, S17-5). Symbols of at least
 * 80 mm (template-spec section 4). No title band, so the cells get the whole page; the
 * routine title stays the PDF title. The "now" card has the thicker frame (section 4).
 */
export const NOW_NEXT = {
  ...FOOTER,
  gapMm: 6,
  headingMm: 10,
  headingGapMm: 2,
  cardInsetMm: 3,
  minSymbolMm: 80,
  labelGapMm: 2,
  labelMm: 14,
  nowStrokePt: 3,
  nextStrokePt: 1,
  /** White space between the cells and the footer band. */
  footerClearMm: 2,
} as const;

export interface NowNextCard {
  stepId: string;
  label: string | null;
  image: string;
}

export interface NowNextPage {
  now: NowNextCard;
  /** Null on the single page of a one-step routine. */
  next: NowNextCard | null;
  /** One line per distinct credit of the symbols on this page (PDF-03, PIC-07). */
  credits: string[];
}

export interface NowNextModel {
  template: 'now-next';
  templateVersion: string;
  title: string;
  lang: string;
  region: string | null;
  dir: 'ltr' | 'rtl';
  fonts: readonly string[];
  paper: PaperSize;
  geometry: typeof NOW_NEXT;
  footerMm: number;
  /**
   * Side by side when the content area is at least as wide as it is tall, else stacked;
   * the other way when only that one reaches 80 mm symbols.
   */
  arrangement: 'side-by-side' | 'stacked';
  cellWidthMm: number;
  /** Card height, without the heading above it. */
  cardHeightMm: number;
  symbolMm: number;
  headings: { now: string; next: string };
  appLine: string;
  date: DateParts;
  pages: NowNextPage[];
}

const toCard = (s: PreparedStep): NowNextCard => ({
  stepId: s.stepId,
  label: s.label,
  image: s.image,
});

export async function buildNowNextModel(p: Prepared): Promise<BuiltModel<NowNextModel>> {
  const widthMm = p.paper.widthMm - 2 * NOW_NEXT.marginMm;
  const footerMm = await p.footerMm(widthMm);
  const heightMm = p.paper.heightMm - 2 * NOW_NEXT.marginMm - footerMm - NOW_NEXT.footerClearMm;
  const plan = (arrangement: NowNextModel['arrangement']) => {
    const side = arrangement === 'side-by-side';
    const cellWidthMm = side ? (widthMm - NOW_NEXT.gapMm) / 2 : widthMm;
    const cellHeightMm = side ? heightMm : (heightMm - NOW_NEXT.gapMm) / 2;
    const cardHeightMm = cellHeightMm - NOW_NEXT.headingMm - NOW_NEXT.headingGapMm;
    const symbolMm = Math.min(
      cellWidthMm - 2 * NOW_NEXT.cardInsetMm,
      cardHeightMm -
        2 * NOW_NEXT.cardInsetMm -
        (p.showLabels ? NOW_NEXT.labelGapMm + NOW_NEXT.labelMm : 0),
    );
    return { arrangement, cellWidthMm, cardHeightMm, symbolMm };
  };
  // Prefer the arrangement that follows the page shape; near-square custom paper may only
  // reach 80 mm the other way.
  const preferred = plan(widthMm >= heightMm ? 'side-by-side' : 'stacked');
  const other = plan(preferred.arrangement === 'side-by-side' ? 'stacked' : 'side-by-side');
  const layout = preferred.symbolMm >= NOW_NEXT.minSymbolMm ? preferred : other;
  const { arrangement, cellWidthMm, cardHeightMm, symbolMm } = layout;
  if (symbolMm < NOW_NEXT.minSymbolMm) {
    throw new RenderError(
      'paper-too-small',
      `Paper leaves ${Math.floor(Math.max(preferred.symbolMm, other.symbolMm))} mm per symbol, now/next needs 80 mm`,
    );
  }

  // Pair each step with the one after it; a one-step routine gets an empty "next".
  const pairs: [PreparedStep, PreparedStep | null][] =
    p.steps.length === 1
      ? p.steps.map((now) => [now, null])
      : p.steps.flatMap((now, i): [PreparedStep, PreparedStep][] => {
          const next = p.steps[i + 1];
          return next ? [[now, next]] : [];
        });
  const pages: NowNextPage[] = [];
  for (const [now, next] of pairs) {
    pages.push({
      now: toCard(now),
      next: next && toCard(next),
      credits: await p.credits(refsOf(next ? [now, next] : [now])),
    });
  }

  const headings = { now: p.message('pdf.nowNext.now'), next: p.message('pdf.nowNext.next') };
  checkGlyphs([
    p.title,
    p.appLine,
    headings.now,
    headings.next,
    ...p.steps.map((s) => s.label ?? ''),
    ...pages.flatMap((pg) => pg.credits),
  ]);

  return {
    mainPath: p.template.mainPath,
    files: p.files,
    creationTimestamp: p.creationTimestamp,
    model: {
      template: 'now-next',
      templateVersion: p.template.version,
      title: p.title,
      lang: p.lang,
      region: p.region,
      dir: p.dir,
      fonts: FONT_STACK,
      paper: p.paper,
      geometry: NOW_NEXT,
      footerMm,
      arrangement,
      cellWidthMm,
      cardHeightMm,
      symbolMm,
      headings,
      appLine: p.appLine,
      date: p.date,
      pages,
    },
  };
}
