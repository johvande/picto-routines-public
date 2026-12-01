// horizontal-row planner (S-17, template-spec section 2): one row of 3 to 8 cards per
// page, in reading order (`layout.direction`). Cards per page, card width, symbol size and
// credits per page are decided here; the Typst template only draws.
import { FONT_STACK } from '../fonts/manifest.js';
import { RenderError } from './errors.js';
import type { PaperSize } from './paper.js';
import {
  FOOTER,
  checkGlyphs,
  paginate,
  refsOf,
  type BuiltModel,
  type DateParts,
  type Prepared,
} from './prepare.js';

/**
 * Row geometry in millimetres (Claude's starting values, S17-1): 30 mm symbols at least
 * (A11Y-03), so a card is at least 34 mm wide; the symbol grows with the card up to 60 mm.
 */
export const ROW = {
  ...FOOTER,
  titleMm: 10,
  titleGapMm: 2,
  /** Gap between cards; a cut line runs down its middle. */
  gapMm: 3,
  cardInsetMm: 2,
  minSymbolMm: 30,
  maxSymbolMm: 60,
  /** Label area under the symbol: at most 2 lines, 20 pt down to 12 pt. */
  labelGapMm: 2,
  labelMm: 14,
  /** Time band above the cards, done-box band below them. */
  timeMm: 8,
  timeGapMm: 2,
  doneMm: 12,
  doneGapMm: 3,
  minCardsPerPage: 3,
  maxCardsPerPage: 8,
} as const;

export interface RowCard {
  stepId: string;
  label: string | null;
  time: string | null;
  doneBox: boolean;
  image: string;
}

export interface RowPage {
  cards: RowCard[];
  /** One line per distinct credit of the symbols on this page (PDF-03, PIC-07). */
  credits: string[];
}

export interface HorizontalRowModel {
  template: 'horizontal-row';
  templateVersion: string;
  title: string;
  lang: string;
  region: string | null;
  dir: 'ltr' | 'rtl';
  fonts: readonly string[];
  paper: PaperSize;
  geometry: typeof ROW;
  footerMm: number;
  /** Height of the area under the title that holds the row; the row is centred in it. */
  bodyMm: number;
  cardWidthMm: number;
  cardHeightMm: number;
  symbolMm: number;
  bands: { time: boolean; done: boolean };
  cutLines: boolean;
  appLine: string;
  date: DateParts;
  pages: RowPage[];
}

export async function buildRowModel(p: Prepared): Promise<BuiltModel<HorizontalRowModel>> {
  const cards: RowCard[] = p.steps.map((s) => ({
    stepId: s.stepId,
    label: s.label,
    time: s.time,
    doneBox: s.doneBox,
    image: s.image,
  }));
  const bands = { time: cards.some((c) => c.time !== null), done: cards.some((c) => c.doneBox) };

  const contentWidthMm = p.paper.widthMm - 2 * ROW.marginMm;
  const minCardMm = ROW.minSymbolMm + 2 * ROW.cardInsetMm;
  const fit = Math.floor((contentWidthMm + ROW.gapMm) / (minCardMm + ROW.gapMm));
  if (fit < ROW.minCardsPerPage) {
    throw new RenderError('paper-too-small', `Paper fits ${fit} cards, the row needs 3`);
  }
  const perPage = Math.min(fit, ROW.maxCardsPerPage, cards.length);
  const cardWidthMm = (contentWidthMm - (perPage - 1) * ROW.gapMm) / perPage;

  const footerMm = await p.footerMm(contentWidthMm);
  const bodyMm = p.paper.heightMm - 2 * ROW.marginMm - footerMm - ROW.titleMm - ROW.titleGapMm;
  const cardAroundSymbol = 2 * ROW.cardInsetMm + (p.showLabels ? ROW.labelGapMm + ROW.labelMm : 0);
  const aroundSymbol =
    cardAroundSymbol +
    (bands.time ? ROW.timeMm + ROW.timeGapMm : 0) +
    (bands.done ? ROW.doneGapMm + ROW.doneMm : 0);
  const symbolMm = Math.min(
    cardWidthMm - 2 * ROW.cardInsetMm,
    ROW.maxSymbolMm,
    bodyMm - aroundSymbol,
  );
  if (symbolMm < ROW.minSymbolMm) {
    throw new RenderError(
      'paper-too-small',
      `Paper leaves ${Math.floor(bodyMm)} mm for the row, a 30 mm symbol needs ${aroundSymbol + ROW.minSymbolMm} mm`,
    );
  }

  const pages: RowPage[] = [];
  for (const [i, pageCards] of paginate(cards, perPage).entries()) {
    const pageSteps = p.steps.slice(i * perPage, i * perPage + perPage);
    pages.push({ cards: pageCards, credits: await p.credits(refsOf(pageSteps)) });
  }

  checkGlyphs([
    p.title,
    p.appLine,
    ...cards.flatMap((c) => [c.label ?? '', c.time ?? '']),
    ...pages.flatMap((pg) => pg.credits),
  ]);

  return {
    mainPath: p.template.mainPath,
    files: p.files,
    creationTimestamp: p.creationTimestamp,
    model: {
      template: 'horizontal-row',
      templateVersion: p.template.version,
      title: p.title,
      lang: p.lang,
      region: p.region,
      dir: p.dir,
      fonts: FONT_STACK,
      paper: p.paper,
      geometry: ROW,
      footerMm,
      bodyMm,
      cardWidthMm,
      cardHeightMm: cardAroundSymbol + symbolMm,
      symbolMm,
      bands,
      // Schema default (routine.schema.json); Ajv runs without useDefaults.
      cutLines: p.options.cutLines ?? true,
      appLine: p.appLine,
      date: p.date,
      pages,
    },
  };
}
