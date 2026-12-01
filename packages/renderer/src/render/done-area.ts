// The "Klaar" (all done) card (layout.options.doneArea, parent research 30 Nov 2026): a card
// after the last step where the child puts finished cards, like a "klaar bak" or an "all
// done" pocket. Its picture is drawn here, not taken from a symbol set: a dashed place with a
// tick, so it needs no licence credit and works with every set and in black and white.
// Fixed bytes, so the PDF stays deterministic.

export const DONE_AREA_STEP_ID = 'done-area';

export const DONE_AREA_SVG = new TextEncoder().encode(
  [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">',
    '<rect x="4" y="4" width="92" height="92" rx="10" fill="none" stroke="#333333"',
    ' stroke-width="3" stroke-dasharray="8 6"/>',
    '<path d="M28 52 L44 68 L74 34" fill="none" stroke="#333333" stroke-width="9"',
    ' stroke-linecap="round" stroke-linejoin="round"/>',
    '</svg>',
    '',
  ].join(''),
);
