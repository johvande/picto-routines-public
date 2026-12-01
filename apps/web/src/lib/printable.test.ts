import { describe, expect, it } from 'vitest';
import { hasEmoji } from './printable';

describe('hasEmoji', () => {
  it('finds emoji, flags, skin tones, keycaps and joined families', () => {
    for (const text of ['Ontbijt 🥣', '🇧🇪', '👍🏽', '1️⃣', '👨‍👩‍👧', 'zon ☀️', '✂']) {
      expect(hasEmoji(text), text).toBe(true);
    }
  });

  it('passes plain text in any script, digits, punctuation and ©®™', () => {
    for (const text of ['Tanden poetsen', 'Café à 7:00', 'Χορεύω', 'Ранец', '#1 * 2', 'Lego® ©™']) {
      expect(hasEmoji(text), text).toBe(false);
    }
  });
});
