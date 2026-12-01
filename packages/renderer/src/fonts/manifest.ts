// Font candidates and the committed font files (PDF-04). The files live in
// packages/renderer/fonts/, copied byte for byte from pinned pnpm packages by
// `pnpm --filter @picto/renderer fonts:coverage --write`. The default font is
// picked by the PDF-04 rule in ./coverage.ts; a test keeps DEFAULT_FONT_ID in
// step with that pick and with fonts/coverage.md.
import { fileURLToPath } from 'node:url';

export const FONTS_DIR = fileURLToPath(new URL('../../fonts/', import.meta.url));

export type FontId = 'andika' | 'atkinson-hyperlegible' | 'noto-sans';

export interface FontFace {
  readonly weight: 400 | 700;
  /** Path relative to FONTS_DIR. */
  readonly file: string;
  /** Module path of the source file inside the npm package. */
  readonly source: string;
}

export interface FontCandidate {
  readonly id: FontId;
  readonly family: string;
  /**
   * Candidate for the child-friendly default named in PDF-04 (Andika,
   * Atkinson Hyperlegible). Noto Sans is the coverage fallback.
   */
  readonly childFriendly: boolean;
  /** npm package the files come from. */
  readonly package: string;
  readonly licence: 'OFL-1.1';
  /** Licence text, relative to FONTS_DIR. */
  readonly licenceFile: string;
  /** Licence text inside the npm package. */
  readonly licenceSource: string;
  readonly faces: readonly FontFace[];
}

function expoFont(
  id: FontId,
  family: string,
  childFriendly: boolean,
  fileStem: string,
): FontCandidate {
  const pkg = `@expo-google-fonts/${id}`;
  const face = (weight: 400 | 700, style: string): FontFace => ({
    weight,
    file: `${id}/${fileStem}-${style}.ttf`,
    source: `${pkg}/${weight}${style}/${fileStem}_${weight}${style}.ttf`,
  });
  return {
    id,
    family,
    childFriendly,
    package: pkg,
    licence: 'OFL-1.1',
    licenceFile: `${id}/OFL.txt`,
    licenceSource: `${pkg}/LICENSE_FONT`,
    faces: [face(400, 'Regular'), face(700, 'Bold')],
  };
}

/** In PDF-04 option order; the rule takes the first child-friendly font with full coverage. */
export const FONT_CANDIDATES: readonly FontCandidate[] = [
  expoFont('andika', 'Andika', true, 'Andika'),
  expoFont('atkinson-hyperlegible', 'Atkinson Hyperlegible', true, 'AtkinsonHyperlegible'),
  expoFont('noto-sans', 'Noto Sans', false, 'NotoSans'),
];

/** Fallback named in PDF-04. */
export const FALLBACK_FONT_ID: FontId = 'noto-sans';

/** Result of the PDF-04 rule over fonts/coverage.md. Regenerate, do not hand-edit. */
export const DEFAULT_FONT_ID: FontId = 'noto-sans';

export function fontCandidate(id: FontId): FontCandidate {
  const candidate = FONT_CANDIDATES.find((font) => font.id === id);
  if (!candidate) throw new Error(`Unknown font ${id}`);
  return candidate;
}

/** Family names in fallback order, for the renderer's font stack. */
export const FONT_STACK: readonly string[] = [
  ...new Set([fontCandidate(DEFAULT_FONT_ID).family, fontCandidate(FALLBACK_FONT_ID).family]),
];
