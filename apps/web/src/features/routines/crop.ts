// Square crop of a parent photo (S-26, PIC-09), done in the browser on a canvas: the parent
// zooms and moves the square with sliders (no dragging needed, WCAG 2.5.7). The canvas copy is
// re-encoded as JPEG, which leaves out the camera's metadata (GPS position, time); the server
// checks again. Pure functions here; the canvas work is in PhotoPicker.tsx.

/** Pixels per side of the uploaded photo: sharp on a card, a few hundred kB as JPEG. */
export const CROP_OUTPUT_PX = 1024;
/** The server's smallest side (apps/api photo-image.ts PHOTO_SIDE_PX.min). */
export const MIN_CROP_PX = 16;
/** Most the parent can zoom in. */
export const MAX_ZOOM = 4;

export interface CropControls {
  /** 1 (whole short side) to MAX_ZOOM. */
  zoom: number;
  /** Where the square sits, 0 (left or top) to 1 (right or bottom). */
  x: number;
  y: number;
}

export interface CropRect {
  /** Source square in image pixels. */
  sx: number;
  sy: number;
  side: number;
  /** Side of the canvas the square is drawn to. */
  out: number;
}

const clamp = (n: number, min: number, max: number) =>
  Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;

/** The square to cut from an image of this size, or null when it would be too small. */
export function cropRect(
  image: { width: number; height: number },
  controls: CropControls,
): CropRect | null {
  const zoom = clamp(controls.zoom, 1, MAX_ZOOM);
  const side = Math.floor(Math.min(image.width, image.height) / zoom);
  if (side < MIN_CROP_PX) return null;
  return {
    sx: Math.round((image.width - side) * clamp(controls.x, 0, 1)),
    sy: Math.round((image.height - side) * clamp(controls.y, 0, 1)),
    side,
    out: Math.min(side, CROP_OUTPUT_PX),
  };
}
