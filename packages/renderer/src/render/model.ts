// Routine to template parameters (PDF-02). Everything that decides the output happens
// here, in plain data: pagination, which credits go on which page, image files, dates.
// The Typst templates only draw what they are given.
import type { Routine } from '@picto/schema';
import {
  checkGlyphs,
  prepareRoutine,
  printable,
  refsOf,
  type BuiltModel,
  type ModelDeps,
  type Prepared,
} from './prepare.js';
import { HOW_TO_FROM } from './templates.js';
import type { RenderWarning } from './warnings.js';
import { buildCutOutModel, type CutOutCardsModel } from './cut-out.js';
import { buildNowNextModel, type NowNextModel } from './now-next.js';
import { buildRowModel, type HorizontalRowModel } from './row.js';
import { buildStripModel, type VerticalStripModel } from './strip.js';

export { FALLBACK_TIMESTAMP, type BuiltModel, type DateParts, type ModelDeps } from './prepare.js';
export { CUT_OUT, type CutCard, type CutOutCardsModel, type CutPage } from './cut-out.js';
export { NOW_NEXT, type NowNextCard, type NowNextModel, type NowNextPage } from './now-next.js';
export { ROW, type HorizontalRowModel, type RowCard, type RowPage } from './row.js';
export { STRIP, type StripPage, type StripRow, type VerticalStripModel } from './strip.js';
export { TEMPLATES, type TemplateId } from './templates.js';

/** Text of the "how to use your cards" page (layout.options.howToPage). */
export interface HowTo {
  title: string;
  items: string[];
  /** Every credit of the routine: the page shows no symbols but keeps the footer (PDF-03). */
  credits: string[];
}

/** One extra page after the planned pages; its footer has the app line and no credits. */
export type RenderModel = (
  VerticalStripModel | HorizontalRowModel | CutOutCardsModel | NowNextModel
) & { howTo?: HowTo };

const HOW_TO_ITEMS = [
  'pdf.howTo.item1',
  'pdf.howTo.item2',
  'pdf.howTo.item3',
  'pdf.howTo.item4',
  'pdf.howTo.item5',
] as const;

/** Pages Typst should lay out: the planned pages plus the how-to page. */
export const plannedPageCount = (model: RenderModel) => model.pages.length + (model.howTo ? 1 : 0);

export interface BuiltRenderModel extends BuiltModel<RenderModel> {
  /** Warnings found before Typst runs (photos in bw). */
  warnings: RenderWarning[];
}

function buildFor(prepared: Prepared): Promise<BuiltModel<RenderModel>> {
  switch (prepared.template.id) {
    case 'vertical-strip':
      return buildStripModel(prepared);
    case 'horizontal-row':
      return buildRowModel(prepared);
    case 'cut-out-cards':
      return buildCutOutModel(prepared);
    case 'now-next':
      return buildNowNextModel(prepared);
  }
}

export async function buildRenderModel(
  routine: Routine,
  deps: ModelDeps,
): Promise<BuiltRenderModel> {
  const prepared = await prepareRoutine(routine, deps);
  const built = await buildFor(prepared);
  const howTo =
    (prepared.options.howToPage ?? false) && HOW_TO_FROM.has(prepared.template.version)
      ? {
          title: printable(prepared.message('pdf.howTo.title')),
          items: HOW_TO_ITEMS.map((id) => printable(prepared.message(id))),
          credits: await prepared.credits(refsOf(prepared.steps)),
        }
      : undefined;
  // The templates turn font fallback off, so the how-to text joins the refusal path (S15-2).
  if (howTo) checkGlyphs([howTo.title, ...howTo.items, ...howTo.credits]);
  const model: RenderModel = howTo ? { ...built.model, howTo } : built.model;
  return { ...built, model, warnings: prepared.warnings };
}
