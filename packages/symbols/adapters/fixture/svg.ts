// Placeholder pictograms, drawn by code (CC0). They only need to be distinct, printable
// and obviously not real symbols: a category colour, a category shape and a dot code for
// the concept's position in its category. No text, so no font is involved.

const PALETTE = [
  '#f4a261',
  '#2a9d8f',
  '#e9c46a',
  '#8ab17d',
  '#e76f51',
  '#90bede',
  '#c3aed6',
  '#f7b2bd',
  '#b5838d',
  '#a8dadc',
  '#ffd166',
  '#06d6a0',
  '#cdb4db',
  '#bde0fe',
] as const;

const round = (n: number) => Math.round(n * 10) / 10;

/** Regular polygon (sides >= 3) or a circle (sides = 0), centred in the upper area. */
function shape(sides: number): string {
  const cx = 100;
  const cy = 76;
  const r = 50;
  if (sides === 0) return `<circle cx="${cx}" cy="${cy}" r="${r}"/>`;
  const points = Array.from({ length: sides }, (_, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / sides;
    return `${round(cx + r * Math.cos(a))},${round(cy + r * Math.sin(a))}`;
  });
  return `<polygon points="${points.join(' ')}"/>`;
}

export const MAX_PER_CATEGORY = 24;

/** Dots in a 6 by 4 grid below the shape; the count is the 1-based index in the category. */
function dots(count: number): string {
  if (count > MAX_PER_CATEGORY) {
    throw new Error(`placeholder dot code holds at most ${MAX_PER_CATEGORY} concepts per category`);
  }
  return Array.from({ length: count }, (_, i) => {
    const x = 40 + (i % 6) * 24;
    const y = 146 + Math.floor(i / 6) * 13;
    return `<circle cx="${x}" cy="${y}" r="4.5"/>`;
  }).join('');
}

const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function placeholderSvg(input: {
  title: string;
  categoryIndex: number;
  indexInCategory: number;
}): string {
  const fill = PALETTE[input.categoryIndex % PALETTE.length] ?? PALETTE[0];
  const sides = [0, 3, 4, 5, 6, 8][input.categoryIndex % 6] ?? 0;
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">' +
    `<title>${escapeXml(input.title)}</title>` +
    `<rect x="4" y="4" width="192" height="192" rx="24" fill="${fill}" stroke="#1d1d1d" stroke-width="6"/>` +
    `<g fill="#ffffff" stroke="#1d1d1d" stroke-width="5">${shape(sides)}</g>` +
    `<g fill="#1d1d1d">${dots(input.indexInCategory + 1)}</g>` +
    '</svg>\n'
  );
}
