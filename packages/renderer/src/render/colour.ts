// Which image a set symbol prints with (PDF-06, ADR-0045, ADR-0030). Colour mode prints
// the asset. Black-and-white mode, in this order: the set's own variant
// (`asset.bwVariantPath`); the asset itself when the record tags it black-and-white; the
// greyscale filter when the record's licence says `modificationAllowed: true`. Otherwise
// the symbol cannot print in black and white and the caller refuses the routine. Licence
// facts come from the record only; a missing `modificationAllowed` counts as not allowed.
// A variant or bw-tagged asset that still has colour is refused (`bw-unsupported-asset`).
import type { SymbolMetadataRecord } from '@picto/schema';
import type { RenderAssets } from './assets.js';
import { RenderError } from './errors.js';
import { assertGreyAsset, greyscaleAsset } from './greyscale.js';

export type ColourMode = 'colour' | 'bw';

export interface SymbolImage {
  bytes: Uint8Array;
  format: 'svg' | 'png';
}

/** Format of a variant file, from its extension (the record has no format field for it). */
function variantFormat(path: string): 'svg' | 'png' {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  if (ext === 'svg' || ext === 'png') return ext;
  throw new RenderError('bw-unsupported-asset', 'Black-and-white variant is not SVG or PNG');
}

/**
 * The image for `record` in `mode`; `asset` is the record's checked asset bytes. Null when
 * bw is asked and the set allows neither a variant nor the filter.
 */
export async function symbolImage(
  record: SymbolMetadataRecord,
  asset: Uint8Array,
  mode: ColourMode,
  assets: RenderAssets,
): Promise<SymbolImage | null> {
  const original = { bytes: asset, format: record.asset.format };
  if (mode === 'colour') return original;
  const variant = record.asset.bwVariantPath;
  if (variant !== undefined) {
    const format = variantFormat(variant);
    const bytes = await assets.symbolAsset(variant);
    assertGreyAsset(bytes, format);
    return { bytes, format };
  }
  if (record.tags.colour === 'bw') {
    assertGreyAsset(asset, record.asset.format);
    return original;
  }
  if (record.licence.modificationAllowed === true) {
    return { bytes: greyscaleAsset(asset, record.asset.format), format: record.asset.format };
  }
  return null;
}
