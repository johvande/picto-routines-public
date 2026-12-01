// cut-out-cards planner (S-17, template-spec section 2): single cards in an N-up grid for
// velcro boards and lamination. `layout.options.cardsPerPage` sets N; per-step
// `locationCopy` adds an extra card. The grid, symbol size and credits per page are
// decided here; the Typst template only draws.
import { FONT_STACK } from '../fonts/manifest.js';
import { CardsPerPageError, RenderError } from './errors.js';
import type { PaperSize } from './paper.js';
import {
  FOOTER,
  checkGlyphs,
  paginate,
  refsOf,
  type BuiltModel,
  type DateParts,
  type Prepared,
  type PreparedStep,
} from './prepare.js';

/**
 * Cut-out geometry in millimetres (Claude's starting values, S17-2). Symbols of at least
 * 50 mm (template-spec section 4); 6 mm between cards so a cut line in the middle leaves
 * 3 mm of white on each side.
 */
export const CUT_OUT = {
  ...FOOTER,
  titleMm: 10,
  titleGapMm: 2,
  gapMm: 6,
  cardInsetMm: 3,
  minSymbolMm: 50,
  labelGapMm: 2,
  labelMm: 14,
  /** Schema limit of `cardsPerPage`. */
  maxCardsPerPage: 24,
  /** White space between the grid and the footer band, so cards never touch the credits. */
  footerClearMm: 2,
} as const;

export interface CutCard {
  stepId: string;
  label: string | null;
  image: string;
  /** Extra copy for the place where the activity happens (`locationCopy`). */
  copy: boolean;
}

export interface CutPage {
  cards: CutCard[];
  /** One line per distinct credit of the symbols on this page, copies included (PDF-03). */
  credits: string[];
}

export interface CutOutCardsModel {
  template: 'cut-out-cards';
  templateVersion: string;
  title: string;
  lang: string;
  region: string | null;
  dir: 'ltr' | 'rtl';
  fonts: readonly string[];
  paper: PaperSize;
  geometry: typeof CUT_OUT;
  footerMm: number;
  cardsPerPage: number;
  grid: { columns: number; rows: number };
  cellWidthMm: number;
  cellHeightMm: number;
  symbolMm: number;
  cutLines: boolean;
  appLine: string;
  date: DateParts;
  pages: CutPage[];
}

interface GridFit {
  columns: number;
  rows: number;
  cellWidthMm: number;
  cellHeightMm: number;
  symbolMm: number;
}

/** The grid for `n` cards in a `width` by `height` area with the largest symbol (ties: fewer columns). */
function bestGrid(n: number, width: number, height: number, labelMm: number): GridFit {
  const fit = (columns: number): GridFit => {
    const rows = Math.ceil(n / columns);
    const cellWidthMm = (width - (columns - 1) * CUT_OUT.gapMm) / columns;
    const cellHeightMm = (height - (rows - 1) * CUT_OUT.gapMm) / rows;
    const symbolMm = Math.min(
      cellWidthMm - 2 * CUT_OUT.cardInsetMm,
      cellHeightMm - 2 * CUT_OUT.cardInsetMm - labelMm,
    );
    return { columns, rows, cellWidthMm, cellHeightMm, symbolMm };
  };
  let best = fit(1);
  for (let columns = 2; columns <= n; columns++) {
    const candidate = fit(columns);
    if (candidate.symbolMm > best.symbolMm) best = candidate;
  }
  return best;
}

const toCard = (s: PreparedStep, copy: boolean): CutCard => ({
  stepId: s.stepId,
  label: s.label,
  image: s.image,
  copy,
});

export async function buildCutOutModel(p: Prepared): Promise<BuiltModel<CutOutCardsModel>> {
  // Location copies follow all steps, in step order, so the routine itself stays together.
  const items = [
    ...p.steps.map((s) => ({ step: s, copy: false })),
    ...p.steps.filter((s) => s.locationCopy).map((s) => ({ step: s, copy: true })),
  ];

  const widthMm = p.paper.widthMm - 2 * CUT_OUT.marginMm;
  const footerMm = await p.footerMm(widthMm);
  const heightMm =
    p.paper.heightMm -
    2 * CUT_OUT.marginMm -
    footerMm -
    CUT_OUT.footerClearMm -
    CUT_OUT.titleMm -
    CUT_OUT.titleGapMm;
  const labelMm = p.showLabels ? CUT_OUT.labelGapMm + CUT_OUT.labelMm : 0;
  const readable = (n: number) =>
    bestGrid(n, widthMm, heightMm, labelMm).symbolMm >= CUT_OUT.minSymbolMm;

  let max = 0;
  while (max < CUT_OUT.maxCardsPerPage && readable(max + 1)) max += 1;
  if (max === 0) {
    throw new RenderError('paper-too-small', 'Paper cannot hold one card with a 50 mm symbol');
  }
  const asked = p.options.cardsPerPage;
  // The schema allows 1 to 24; a value past validation must not reach paginate.
  if (asked !== undefined && (!Number.isInteger(asked) || asked < 1)) {
    throw new RenderError('cards-per-page', `cardsPerPage ${asked} is not a whole number from 1`);
  }
  if (asked !== undefined && asked > max) throw new CardsPerPageError(asked, max);
  // A short routine gets fewer, larger cards; an explicit value keeps its grid (S17-2).
  const cardsPerPage = asked ?? Math.min(max, items.length);
  const grid = bestGrid(cardsPerPage, widthMm, heightMm, labelMm);

  const pages: CutPage[] = [];
  for (const pageItems of paginate(items, cardsPerPage)) {
    pages.push({
      cards: pageItems.map((it) => toCard(it.step, it.copy)),
      credits: await p.credits(refsOf(pageItems.map((it) => it.step))),
    });
  }

  checkGlyphs([
    p.title,
    p.appLine,
    ...p.steps.map((s) => s.label ?? ''),
    ...pages.flatMap((pg) => pg.credits),
  ]);

  return {
    mainPath: p.template.mainPath,
    files: p.files,
    creationTimestamp: p.creationTimestamp,
    model: {
      template: 'cut-out-cards',
      templateVersion: p.template.version,
      title: p.title,
      lang: p.lang,
      region: p.region,
      dir: p.dir,
      fonts: FONT_STACK,
      paper: p.paper,
      geometry: CUT_OUT,
      footerMm,
      cardsPerPage,
      grid: { columns: grid.columns, rows: grid.rows },
      cellWidthMm: grid.cellWidthMm,
      cellHeightMm: grid.cellHeightMm,
      symbolMm: grid.symbolMm,
      // Schema default (routine.schema.json); Ajv runs without useDefaults.
      cutLines: p.options.cutLines ?? true,
      appLine: p.appLine,
      date: p.date,
      pages,
    },
  };
}
