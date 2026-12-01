// Renderer: routine in, deterministic PDF out (PDF-01, PDF-02, QA-04). Same routine,
// template version and Typst version give the same bytes.
import type { Routine } from '@picto/schema';
import type { SymbolLibrary } from '@picto/symbols';
import { createTypstEngine, type LayoutMark, type TypstEngine } from '../typst/engine.js';
import type { RenderAssets } from './assets.js';
import { RenderError } from './errors.js';
import {
  buildRenderModel,
  plannedPageCount,
  type BuiltRenderModel,
  type RenderModel,
} from './model.js';
import type { RenderWarning } from './warnings.js';

export interface RendererDeps {
  symbols: SymbolLibrary;
  assets: RenderAssets;
  /** Shared engine; one is created on first use when left out. */
  engine?: TypstEngine;
  /** How to create the engine on first use. Defaults to createTypstEngine. */
  createEngine?: () => Promise<TypstEngine>;
}

/** One card on the page, in millimetres from the top and left edges. */
export interface CardBox {
  top: number;
  bottom: number;
  left: number;
  right: number;
  /** An extra location copy (cut-out cards). */
  copy: boolean;
  /** `now` or `next` on now/next pages, else null. */
  role: string | null;
}

/** Where things landed on one page, in millimetres from the top edge. For layout tests. */
export interface PageLayout {
  page: number;
  pageHeight: number;
  rows: { top: number; bottom: number }[];
  footerTop: number;
  footerBottom: number;
  /** Card boxes of the card templates, in model order (S-17). The strip reports rows. */
  cards: CardBox[];
  doneBoxes: number;
  cutLines: number;
  /**
   * Lowest point of any cut line on the page; null without cut lines, and always null for
   * vertical-strip 1.0.0, whose probes mark the gap top rather than the line.
   */
  lowestCutLine: number | null;
  /** Size in points and line count each label was printed with, in row order; truncated
   * when even 12 pt needed more than 2 lines. */
  labels: { size: number; lines: number; truncated: boolean }[];
}

export interface RenderResult {
  pdf: Buffer;
  pageCount: number;
  template: string;
  templateVersion: string;
  typstVersion: string;
  layout: PageLayout[];
  /**
   * What printed with less than the rules ask, in step order, one per code and step:
   * labels cut at 12 pt (template-spec section 4) and photos in colour in bw mode.
   */
  warnings: RenderWarning[];
}

export interface Renderer {
  /** Throws RenderError (for example UnresolvedStepsError) when the routine cannot be exported. */
  render(routine: Routine): Promise<RenderResult>;
}

function pageLayouts(
  marks: LayoutMark[],
  pageCount: number,
  pageHeight: number,
  template: string,
): PageLayout[] {
  return Array.from({ length: pageCount }, (_, i) => {
    const on = (kind: string) => marks.filter((mk) => mk.page === i + 1 && mk.kind === kind);
    const starts = on('row-start');
    const ends = on('row-end');
    const cardEnds = on('card-end');
    const cutLines = on('cut-line');
    // S-17 templates mark each cut line at its lowest point. vertical-strip 1.0.0 marks the
    // top of the gap instead, so it reports no lowest point.
    const cutBottoms = template === 'vertical-strip' ? [] : cutLines.map((mk) => mk.y);
    return {
      page: i + 1,
      pageHeight,
      rows: starts.map((s, j) => ({ top: s.y, bottom: ends[j]?.y ?? Number.NaN })),
      footerTop: on('footer-top')[0]?.y ?? Number.NaN,
      footerBottom: on('footer-bottom')[0]?.y ?? Number.NaN,
      cards: on('card-start').map((s, j) => {
        const end = cardEnds[j];
        return {
          top: s.y,
          left: Number(s['x']),
          bottom: end?.y ?? Number.NaN,
          right: Number(end?.['x']),
          copy: s['copy'] === true,
          role: typeof s['role'] === 'string' ? s['role'] : null,
        };
      }),
      doneBoxes: on('done-box').length,
      cutLines: cutLines.length,
      lowestCutLine: cutBottoms.length > 0 ? Math.max(...cutBottoms) : null,
      labels: on('label').map((mk) => ({
        size: Number(mk['size']),
        lines: Number(mk['lines']),
        truncated: mk['truncated'] === true,
      })),
    };
  });
}

/** Step IDs of the labels each page prints, in the order the template draws them. */
function labelledSteps(model: RenderModel): string[][] {
  const labelled = (cards: readonly { stepId: string; label: string | null }[]) =>
    cards.filter((c) => c.label !== null).map((c) => c.stepId);
  switch (model.template) {
    case 'vertical-strip':
      return model.pages.map((p) => labelled(p.rows));
    case 'horizontal-row':
    case 'cut-out-cards':
      return model.pages.map((p) => labelled(p.cards));
    case 'now-next':
      return model.pages.map((p) => labelled(p.next ? [p.now, p.next] : [p.now]));
  }
}

/** Prepare-time warnings plus one `label-truncated` per step with a cut label, in step order. */
function renderWarnings(
  built: BuiltRenderModel,
  layout: PageLayout[],
  stepOrder: string[],
): RenderWarning[] {
  const truncated = new Set<string>();
  const planned = labelledSteps(built.model);
  for (const page of layout) {
    const steps = planned[page.page - 1] ?? [];
    // Probes come in drawing order, one per label; any other count is a template bug.
    if (page.labels.length !== steps.length) {
      throw new RenderError(
        'page-overflow',
        `Page ${page.page} printed ${page.labels.length} labels, planned ${steps.length}`,
      );
    }
    page.labels.forEach((label, i) => {
      const stepId = steps[i];
      if (label.truncated && stepId !== undefined) truncated.add(stepId);
    });
  }
  const labelWarnings = stepOrder
    .filter((id) => truncated.has(id))
    .map((stepId): RenderWarning => ({ code: 'label-truncated', stepId }));
  return [...built.warnings, ...labelWarnings].sort(
    (a, b) => stepOrder.indexOf(a.stepId) - stepOrder.indexOf(b.stepId),
  );
}

export function createRenderer(deps: RendererDeps): Renderer {
  let engine: Promise<TypstEngine> | undefined = deps.engine && Promise.resolve(deps.engine);
  const start = deps.createEngine ?? createTypstEngine;
  return {
    async render(routine) {
      const built = await buildRenderModel(routine, deps);
      engine ??= start().catch((error: unknown) => {
        // Do not remember a failed start: the next render tries again.
        engine = undefined;
        throw error;
      });
      const typst = await engine;
      const out = typst.compile({
        mainPath: built.mainPath,
        files: built.files,
        inputs: { model: JSON.stringify(built.model) },
        creationTimestamp: built.creationTimestamp,
      });
      if (out.layout.some((mk) => mk.kind === 'footer-overflow')) {
        throw new RenderError('footer-too-long', 'Credit lines do not fit the footer band');
      }
      const planned = plannedPageCount(built.model);
      if (out.pages !== planned) {
        throw new RenderError(
          'page-overflow',
          `Planned ${planned} pages, Typst laid out ${out.pages}`,
        );
      }
      const layout = pageLayouts(
        out.layout,
        out.pages,
        built.model.paper.heightMm,
        built.model.template,
      );
      return {
        pdf: out.pdf,
        pageCount: out.pages,
        template: built.model.template,
        templateVersion: built.model.templateVersion,
        typstVersion: typst.version,
        layout,
        warnings: renderWarnings(
          built,
          layout,
          routine.steps.map((s) => s.id),
        ),
      };
    },
  };
}
