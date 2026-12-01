// Where the renderer reads image bytes. The API wires the object storage buckets (BE-05);
// tests use an in-memory reader. Nothing is fetched from outside at render time.

export interface PhotoAsset {
  format: 'png' | 'jpg';
  bytes: Uint8Array;
}

export interface RenderAssets {
  /** Bytes of a symbol asset at `SymbolMetadataRecord.asset.path` (public symbol bucket). */
  symbolAsset(path: string): Promise<Uint8Array>;
  /** A parent photo (private bucket). */
  photo(photoId: string): Promise<PhotoAsset>;
}
