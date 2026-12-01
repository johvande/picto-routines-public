import { describe, expect, it } from 'vitest';
import { missingCodePoints } from './glyphs.js';

describe('missingCodePoints', () => {
  it('passes Latin, Greek and Cyrillic text the font stack covers', () => {
    expect(missingCodePoints(['Tanden poetsen', 'Δείπνο 6:30 μ.μ.', 'Вечеря 19:30 ч.'])).toEqual(
      [],
    );
  });

  it('names uncovered code points, sorted and unique', () => {
    expect(missingCodePoints(['\u{1F6BD} a \u{1F6BD}', '一'])).toEqual(['U+4E00', 'U+1F6BD']);
  });

  it('checks space characters other than the plain space, which may lack a glyph', () => {
    expect(missingCodePoints(['a　b'])).toEqual(['U+3000']);
  });
});
