// Why a routine cannot be exported. Messages carry IDs, codes and code points only, never
// titles or labels (CLAUDE.md section 9: no routine content in logs or error reports).

export type RenderErrorCode =
  | 'unresolved-steps'
  | 'template-not-available'
  | 'template-version'
  | 'paper-too-small'
  /** Custom paper outside 50 to 1000 mm per side (template-spec section 3). */
  | 'paper-size'
  /** cut-out-cards: the asked cards per page would shrink symbols under the minimum. */
  | 'cards-per-page'
  | 'missing-glyphs'
  /** `colourMode: bw` for a set with no variant whose licence does not allow a filter (PDF-06). */
  | 'bw-not-allowed'
  /** `colourMode: bw`: an asset the greyscale filter cannot convert with certainty. */
  | 'bw-unsupported-asset'
  | 'asset-checksum'
  /** The credit lines do not fit the footer band even at the smallest size (PDF-03). */
  | 'footer-too-long'
  /** Typst laid out more or fewer pages than planned: a template bug, never shipped. */
  | 'page-overflow';

export class RenderError extends Error {
  override name = 'RenderError';
  constructor(
    readonly code: RenderErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** Export refuses routines whose steps still wait for a symbol pick (PIC-04). */
export class UnresolvedStepsError extends RenderError {
  override name = 'UnresolvedStepsError';
  constructor(readonly stepIds: string[]) {
    super('unresolved-steps', `Steps without a symbol: ${stepIds.join(', ')}`);
  }
}

/** `layout.options.cardsPerPage` asks for more cut-out cards than fit with readable symbols. */
export class CardsPerPageError extends RenderError {
  override name = 'CardsPerPageError';
  constructor(
    readonly asked: number,
    /** Most cards per page that keep the minimum symbol size on this paper. */
    readonly max: number,
  ) {
    super('cards-per-page', `Asked ${asked} cards per page, the paper fits ${max}`);
  }
}

/**
 * `colourMode: bw` needs a set's own black-and-white variant, or a licence that allows the
 * greyscale filter (ADR-0045, ADR-0030); these sets have neither.
 */
export class BwNotAllowedError extends RenderError {
  override name = 'BwNotAllowedError';
  constructor(readonly setIds: string[]) {
    super(
      'bw-not-allowed',
      `No black-and-white variant and no modification right for sets: ${setIds.join(', ')}`,
    );
  }
}

export class MissingGlyphsError extends RenderError {
  override name = 'MissingGlyphsError';
  constructor(readonly codePoints: string[]) {
    super('missing-glyphs', `No glyph in the embedded fonts for ${codePoints.join(', ')}`);
  }
}
