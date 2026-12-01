// Emoji cannot be printed: the card fonts have no emoji, and the renderer refuses a routine
// with a character it cannot draw (missing-glyphs). Name fields check as the parent types, so
// the PDF never fails late on a title or a step name (review 30 Nov 2026, Johan's yes).

/** Emoji pictures, skin tones and the regional letters that make up flags. */
const EMOJI = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}]/u;

/**
 * Code points that are only ever part of an emoji in a name: zero-width joiner, emoji
 * presentation selector and keycap. Written as numbers so no tool turns them into invisible
 * characters in the source.
 */
const EMOJI_PARTS = new Set([0x200d, 0xfe0f, 0x20e3]);

/** Copyright, registered and trade mark are pictographic, but the card fonts have them. */
const IN_FONTS = new Set([0xa9, 0xae, 0x2122]);

/** True when the text holds an emoji or emoji part that the cards cannot print. */
export function hasEmoji(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (EMOJI_PARTS.has(code)) return true;
    if (!IN_FONTS.has(code) && EMOJI.test(char)) return true;
  }
  return false;
}
