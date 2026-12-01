import type { Paper } from '@picto/schema';
import { describe, expect, it } from 'vitest';
import { PAPER_LIMITS, SAFE_MARGIN_MM, paperSizeMm } from './paper.js';

describe('paperSizeMm', () => {
  it.each([
    ['A4', 210, 297],
    ['Letter', 215.9, 279.4],
    ['A5', 148, 210],
  ] as const)('gives %s in portrait and landscape', (size, short, long) => {
    expect(paperSizeMm({ size, orientation: 'portrait' })).toEqual({
      widthMm: short,
      heightMm: long,
    });
    expect(paperSizeMm({ size, orientation: 'landscape' })).toEqual({
      widthMm: long,
      heightMm: short,
    });
  });

  it('keeps custom sides as given without orientation, and turns them with one', () => {
    expect(paperSizeMm({ size: 'custom', widthMm: 300, heightMm: 200 })).toEqual({
      widthMm: 300,
      heightMm: 200,
    });
    expect(
      paperSizeMm({ size: 'custom', widthMm: 300, heightMm: 200, orientation: 'portrait' }),
    ).toEqual({ widthMm: 200, heightMm: 300 });
  });

  it('accepts custom sizes at the limits of template-spec section 3 (50 to 1000 mm)', () => {
    expect(PAPER_LIMITS).toEqual({ minMm: 50, maxMm: 1000 });
    expect(paperSizeMm({ size: 'custom', widthMm: 50, heightMm: 1000 })).toEqual({
      widthMm: 50,
      heightMm: 1000,
    });
  });

  it.each([49.9, 1000.1, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses a custom side of %s mm, which only a routine past validation can carry',
    (side) => {
      expect(() => paperSizeMm({ size: 'custom', widthMm: side, heightMm: 200 })).toThrow(
        expect.objectContaining({ code: 'paper-size' }),
      );
      expect(() => paperSizeMm({ size: 'custom', widthMm: 200, heightMm: side })).toThrow(
        expect.objectContaining({ code: 'paper-size' }),
      );
    },
  );

  it.each(['300', ' 200', '2e2'])(
    'refuses a numeric string side (%j) instead of returning a string',
    (side) => {
      // Only a routine past schema validation can carry a string here.
      const paper = { size: 'custom', widthMm: side, heightMm: 200 } as unknown as Paper;
      expect(() => paperSizeMm(paper)).toThrow(expect.objectContaining({ code: 'paper-size' }));
      const turned = { size: 'custom', widthMm: 200, heightMm: side, orientation: 'portrait' };
      expect(() => paperSizeMm(turned as unknown as Paper)).toThrow(
        expect.objectContaining({ code: 'paper-size' }),
      );
    },
  );

  it('uses a 10 mm safe margin for home printers (PDF-05)', () => {
    expect(SAFE_MARGIN_MM).toBe(10);
  });
});
