import { describe, expect, it } from 'vitest';
import { CROP_OUTPUT_PX, MIN_CROP_PX, cropRect } from './crop';

describe('cropRect', () => {
  it('takes the largest centred square at zoom 1', () => {
    expect(cropRect({ width: 4000, height: 3000 }, { zoom: 1, x: 0.5, y: 0.5 })).toEqual({
      sx: 500,
      sy: 0,
      side: 3000,
      out: CROP_OUTPUT_PX,
    });
  });

  it('moves the square to the edges and zooms in', () => {
    expect(cropRect({ width: 4000, height: 3000 }, { zoom: 2, x: 0, y: 1 })).toEqual({
      sx: 0,
      sy: 1500,
      side: 1500,
      out: CROP_OUTPUT_PX,
    });
    expect(cropRect({ width: 3000, height: 4000 }, { zoom: 1, x: 1, y: 0 })).toEqual({
      sx: 0,
      sy: 0,
      side: 3000,
      out: CROP_OUTPUT_PX,
    });
  });

  it('keeps small photos at their own size and clamps out-of-range controls', () => {
    expect(cropRect({ width: 600, height: 400 }, { zoom: 0.2, x: 7, y: -3 })).toEqual({
      sx: 200,
      sy: 0,
      side: 400,
      out: 400,
    });
  });

  it('refuses a crop smaller than the server accepts', () => {
    expect(cropRect({ width: 20, height: 20 }, { zoom: 4, x: 0.5, y: 0.5 })).toBeNull();
    expect(MIN_CROP_PX).toBe(16);
  });
});
