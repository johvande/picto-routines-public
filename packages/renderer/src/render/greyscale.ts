// Greyscale filter for `colourMode: bw` (PDF-06, ADR-0045). Used only for symbols whose
// licence record allows modification and that have no black-and-white variant of their
// own (colour.ts decides). Deterministic: the same bytes in give the same bytes out.
// Anything the filter cannot turn grey with certainty is refused (`bw-unsupported-asset`)
// rather than printed in colour. Messages name no content (CLAUDE.md section 9).
import { deflateSync, inflateSync } from 'node:zlib';
import { RenderError } from './errors.js';

/** Rec. 709 luma weights on the encoded sRGB values, as CSS `grayscale(1)` uses. */
export const greyLevel = (r: number, g: number, b: number): number =>
  Math.round((2126 * r + 7152 * g + 722 * b) / 10000);

const unsupported = (why: string) =>
  new RenderError('bw-unsupported-asset', `Greyscale filter cannot convert this asset: ${why}`);

export function greyscaleAsset(bytes: Uint8Array, format: 'svg' | 'png'): Uint8Array {
  return format === 'svg' ? greyscaleSvg(bytes) : greyscalePng(bytes);
}

// --- SVG -------------------------------------------------------------------------------

/** CSS named colours (CSS Color Module Level 4), name then hex. */
const NAMED = new Map(
  (
    'aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff ' +
    'beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff ' +
    'blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 ' +
    'chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c ' +
    'cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 ' +
    'darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b ' +
    'darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 ' +
    'darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f ' +
    'darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 ' +
    'deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 ' +
    'floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ' +
    'ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 ' +
    'greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c ' +
    'indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 ' +
    'lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 ' +
    'lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 ' +
    'lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa ' +
    'lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 ' +
    'lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 ' +
    'magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd ' +
    'mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 ' +
    'mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc ' +
    'mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 ' +
    'moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 ' +
    'olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 ' +
    'palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 ' +
    'papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd ' +
    'powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f ' +
    'royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 ' +
    'seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb ' +
    'slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f ' +
    'steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 ' +
    'turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 ' +
    'yellow ffff00 yellowgreen 9acd32'
  )
    .split(' ')
    .flatMap((word, i, all) => (i % 2 === 0 ? [[word, all[i + 1] ?? ''] as const] : [])),
);

/** Values that carry no colour of their own. */
const KEEP = new Set([
  'none',
  'currentcolor',
  'transparent',
  'inherit',
  'initial',
  'unset',
  'context-fill',
  'context-stroke',
]);

const hex2 = (n: number) => n.toString(16).padStart(2, '0');
const greyHex = (r: number, g: number, b: number) => hex2(greyLevel(r, g, b)).repeat(3);

/** One rgb() component: 0 to 255 or a percentage. */
function channel(raw: string): number {
  const value = raw.endsWith('%') ? (Number(raw.slice(0, -1)) / 100) * 255 : Number(raw);
  if (!Number.isFinite(value)) throw unsupported('rgb() component');
  return Math.min(255, Math.max(0, Math.round(value)));
}

/** Called with each colour the SVG rewrite meets, before it is greyed. */
type SeenColour = (r: number, g: number, b: number) => void;

/** The grey for one CSS colour value; refuses syntax it does not know. */
function greyColour(raw: string, seen: SeenColour): string {
  const value = raw.trim();
  const lower = value.toLowerCase();
  if (KEEP.has(lower)) return value;
  // Paint servers inside the file are greyed where they are defined (stop-color).
  const url = /^url\(\s*(['"]?)#[^)'"]+\1\s*\)/u.exec(value);
  if (url) {
    const rest = value.slice(url[0].length);
    return rest.trim() === '' ? value : `${url[0]} ${greyColour(rest, seen)}`;
  }
  const hex = /^#([0-9a-f]{3,8})$/iu.exec(value)?.[1];
  if (hex && [3, 4, 6, 8].includes(hex.length)) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [
      number,
      number,
      number,
    ];
    seen(r, g, b);
    return `#${greyHex(r, g, b)}${full.slice(6).toLowerCase()}`;
  }
  const fn = /^(rgba?)\(\s*([^)]*)\)$/iu.exec(value);
  if (fn) {
    const [, name = 'rgb', args = ''] = fn;
    const [colour = '', alpha] = args.split('/');
    const parts = colour
      .split(/[\s,]+/u)
      .map((p) => p.trim())
      .filter(Boolean);
    const commaAlpha = parts.length === 4 ? parts.pop() : undefined;
    if (parts.length !== 3) throw unsupported('rgb() syntax');
    const [r, g, b] = parts.map(channel) as [number, number, number];
    seen(r, g, b);
    const level = greyLevel(r, g, b);
    const a = (alpha ?? commaAlpha)?.trim();
    return `${name}(${level}, ${level}, ${level}${a ? `, ${a}` : ''})`;
  }
  const named = NAMED.get(lower);
  if (named) {
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(named.slice(i, i + 2), 16)) as [
      number,
      number,
      number,
    ];
    seen(r, g, b);
    return `#${greyHex(r, g, b)}`;
  }
  throw unsupported('colour syntax');
}

const COLOUR_PROPS = 'fill|stroke|stop-color|flood-color|lighting-color|color';
/**
 * Presentation attributes: `fill="..."`, values over several lines included (`s` flag).
 * The look-behind keeps `data-fill` out.
 */
const ATTRIBUTE = new RegExp(`(?<=\\s)(${COLOUR_PROPS})(\\s*=\\s*)(["'])(.*?)\\3`, 'gisu');
/** CSS declarations in `style` attributes and `<style>` elements: `fill: ...`. */
const DECLARATION = new RegExp(
  `(?<=[\\s;{"'])(${COLOUR_PROPS})(\\s*:\\s*)([^;}"'!]+?)(\\s*(?:!important)?\\s*)(?=[;}"'])`,
  'giu',
);
/**
 * Elements whose colours the filter cannot reach: embedded rasters, animations, HTML, and
 * filter primitives that can make colour out of grey. With or without a namespace prefix.
 */
const REFUSED_ELEMENTS =
  /<(?:[^\s<>/:]+:)?(image|animate|animateColor|set|foreignObject|feImage|feColorMatrix|feComponentTransfer|feTurbulence)[\s/>]/iu;
/**
 * XML comments; one can split a property from its value or hide an element name. CDATA
 * sections and processing instructions match too, so a `<!--` inside them is not taken as
 * the start of a comment; they are kept.
 */
const XML_COMMENT = /<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!--[\s\S]*?-->/gu;
/** Style sheets from outside the file: CSS `@import` and `<?xml-stylesheet ...?>`. */
const EXTERNAL_STYLE = /@import|<\?xml-stylesheet/iu;
/** `filter` as attribute or CSS property (vendor prefixes included), and its value. */
const FILTER_ATTRIBUTE = /(?<=\s)(?:[^\s<>=:]+:)?filter\s*=\s*(["'])(.*?)\1/gisu;
const FILTER_DECLARATION =
  /(?<![\w-])(?:-[a-z]+-)?(?:backdrop-)?filter\s*:\s*(url\(\s*(['"]?)#[^)'"]+\2\s*\)[^;}"']*|[^;}"']*)/giu;
/** The only filters the filter allows: none, or one filter defined inside the file. */
const SAFE_FILTER = /^(?:none|url\(\s*(['"]?)#[^)'"]+\1\s*\))$/iu;

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw unsupported('not UTF-8');
  }
}

/** Rewrites every colour value of an SVG to its grey. */
export function greyscaleSvg(bytes: Uint8Array): Uint8Array {
  return new TextEncoder().encode(rewriteSvg(bytes, () => undefined));
}

/** The SVG with every colour greyed; `seen` gets each colour first. Refuses what it cannot reach. */
function rewriteSvg(bytes: Uint8Array, seen: SeenColour): string {
  const decoded = decodeUtf8(bytes);
  // Comments go before any scan, so none can split a name the scans look for.
  const source = decoded.replace(XML_COMMENT, (m) => (m.startsWith('<!--') ? '' : m));
  // Left over: an unclosed comment, or comment marks inside CDATA or an instruction.
  if (source.includes('<!--')) throw unsupported('comment');
  if (REFUSED_ELEMENTS.test(source)) throw unsupported('element');
  // A CSS comment can sit between a property and its colon, out of the regex's reach.
  if (source.includes('/*')) throw unsupported('CSS comment');
  if (EXTERNAL_STYLE.test(source)) throw unsupported('external style sheet');
  // CSS filter functions (sepia(), hue-rotate() and others) can make colour out of grey.
  for (const [, , value = ''] of source.matchAll(FILTER_ATTRIBUTE)) {
    if (!SAFE_FILTER.test(value.trim())) throw unsupported('filter');
  }
  for (const [, value = ''] of source.matchAll(FILTER_DECLARATION)) {
    if (!SAFE_FILTER.test(value.replace(/\s*!important\s*$/iu, '').trim())) {
      throw unsupported('filter');
    }
  }
  return source
    .replace(
      ATTRIBUTE,
      (_, prop: string, eq: string, quote: string, value: string) =>
        `${prop}${eq}${quote}${greyColour(value, seen)}${quote}`,
    )
    .replace(
      DECLARATION,
      (_, prop: string, colon: string, value: string, tail: string) =>
        `${prop}${colon}${greyColour(value, seen)}${tail}`,
    );
}

// --- PNG -------------------------------------------------------------------------------

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** One PNG chunk: length, type, data, CRC. */
export function pngChunk(type: string, data: Uint8Array): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

interface Chunk {
  type: string;
  data: Buffer;
}

function readChunks(bytes: Uint8Array): Chunk[] {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buf.length < 8 || SIGNATURE.some((b, i) => buf[i] !== b)) throw unsupported('not a PNG');
  const chunks: Chunk[] = [];
  let at = 8;
  while (at + 12 <= buf.length) {
    const length = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    if (at + 12 + length > buf.length) throw unsupported('truncated PNG');
    chunks.push({ type, data: buf.subarray(at + 8, at + 8 + length) });
    at += 12 + length;
    if (type === 'IEND') break;
  }
  if (chunks[0]?.type !== 'IHDR' || chunks[0].data.length !== 13) throw unsupported('no IHDR');
  return chunks;
}

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Undoes the per-row filters of a non-interlaced 8-bit image; returns rows without filter bytes. */
function unfilter(raw: Buffer, width: number, height: number, bpp: number): Buffer {
  const stride = width * bpp;
  if (raw.length < height * (stride + 1)) throw unsupported('short image data');
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[src + x] ?? 0;
      const left = x >= bpp ? (out[row + x - bpp] ?? 0) : 0;
      const up = y > 0 ? (out[row - stride + x] ?? 0) : 0;
      const upLeft = y > 0 && x >= bpp ? (out[row - stride + x - bpp] ?? 0) : 0;
      let predictor: number;
      switch (filter) {
        case 0:
          predictor = 0;
          break;
        case 1:
          predictor = left;
          break;
        case 2:
          predictor = up;
          break;
        case 3:
          predictor = Math.floor((left + up) / 2);
          break;
        case 4:
          predictor = paeth(left, up, upLeft);
          break;
        default:
          throw unsupported('row filter');
      }
      out[row + x] = (value + predictor) & 0xff;
    }
  }
  return out;
}

/** Colour-management chunks: a profile, white point or primaries can tint grey pixels. */
const COLOUR_MANAGEMENT = new Set(['iCCP', 'sRGB', 'gAMA', 'cHRM']);

/**
 * Turns a PNG grey. Colour-management chunks (iCCP, sRGB, gAMA, cHRM) are always dropped:
 * the output is plain sRGB grey. Greyscale PNGs keep every other chunk as it is.
 */
export function greyscalePng(bytes: Uint8Array): Uint8Array {
  const chunks = readChunks(bytes);
  const ihdr = (chunks[0] as Chunk).data;
  const width = ihdr.readUInt32BE(0);
  const height = ihdr.readUInt32BE(4);
  const type = ihdr[9];
  const encode = (parts: Chunk[]) =>
    new Uint8Array(
      Buffer.concat([
        Buffer.from(SIGNATURE),
        ...parts.map((c) => pngChunk(c.type, c.data)),
        pngChunk('IEND', Buffer.alloc(0)),
      ]),
    );
  if (type === 0 || type === 4) {
    return encode(chunks.filter((c) => c.type !== 'IEND' && !COLOUR_MANAGEMENT.has(c.type)));
  }
  const find = (t: string) => chunks.find((c) => c.type === t);
  // Colour images also lose their text chunks: they carry nothing but the image.
  const header = { type: 'IHDR', data: ihdr };

  if (type === 3) {
    const idat = Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data));
    const plte = find('PLTE');
    if (!plte || plte.data.length % 3 !== 0) throw unsupported('palette');
    const grey = Buffer.alloc(plte.data.length);
    for (let i = 0; i < grey.length; i += 3) {
      grey.fill(
        greyLevel(plte.data[i] ?? 0, plte.data[i + 1] ?? 0, plte.data[i + 2] ?? 0),
        i,
        i + 3,
      );
    }
    const trns = find('tRNS');
    return encode([
      header,
      { type: 'PLTE', data: grey },
      ...(trns ? [trns] : []),
      { type: 'IDAT', data: idat },
    ]);
  }

  if (type !== 2 && type !== 6) throw unsupported('colour type');
  // A colour key would match other pixels once they are grey.
  if (find('tRNS')) throw unsupported('colour key');
  const { pixels, bpp } = rgbPixels(chunks);
  const stride = width * bpp;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const src = y * stride + x * bpp;
      const dst = y * (stride + 1) + 1 + x * bpp;
      const level = greyLevel(pixels[src] ?? 0, pixels[src + 1] ?? 0, pixels[src + 2] ?? 0);
      raw.fill(level, dst, dst + 3);
      if (bpp === 4) raw[dst + 3] = pixels[src + 3] ?? 0;
    }
  }
  return encode([header, { type: 'IDAT', data: deflateSync(raw, { level: 9 }) }]);
}

/** Pixels without filter bytes of an 8-bit, non-interlaced RGB or RGBA PNG. */
function rgbPixels(chunks: Chunk[]): { pixels: Buffer; bpp: number } {
  const ihdr = (chunks[0] as Chunk).data;
  if (ihdr[8] !== 8) throw unsupported('bit depth');
  if (ihdr[12] !== 0) throw unsupported('interlaced');
  const bpp = ihdr[9] === 2 ? 3 : 4;
  const idat = Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data));
  let inflated: Buffer;
  try {
    inflated = inflateSync(idat);
  } catch {
    throw unsupported('corrupt image data');
  }
  return { pixels: unfilter(inflated, ihdr.readUInt32BE(0), ihdr.readUInt32BE(4), bpp), bpp };
}

// --- Grey check ------------------------------------------------------------------------

const stillColoured = () => unsupported('black-and-white asset still has colour');

/**
 * Refuses an asset that should already be black and white (a set's bw variant, or an asset
 * tagged `colour: bw`) when any SVG colour or PNG pixel or palette entry is not grey, or
 * when the check cannot be sure: what the filter refuses, and PNG profiles or primaries
 * (iCCP, cHRM) that can tint grey pixels. Leaves the bytes alone.
 */
export function assertGreyAsset(bytes: Uint8Array, format: 'svg' | 'png'): void {
  if (format === 'svg') {
    rewriteSvg(bytes, (r, g, b) => {
      if (r !== g || g !== b) throw stillColoured();
    });
    return;
  }
  const chunks = readChunks(bytes);
  if (chunks.some((c) => c.type === 'iCCP' || c.type === 'cHRM')) throw stillColoured();
  const type = (chunks[0] as Chunk).data[9];
  if (type === 0 || type === 4) return;
  if (type === 3) {
    const plte = chunks.find((c) => c.type === 'PLTE');
    if (!plte || plte.data.length % 3 !== 0) throw unsupported('palette');
    for (let i = 0; i < plte.data.length; i += 3) {
      if (plte.data[i] !== plte.data[i + 1] || plte.data[i + 1] !== plte.data[i + 2]) {
        throw stillColoured();
      }
    }
    return;
  }
  if (type !== 2 && type !== 6) throw unsupported('colour type');
  const { pixels, bpp } = rgbPixels(chunks);
  for (let i = 0; i < pixels.length; i += bpp) {
    if (pixels[i] !== pixels[i + 1] || pixels[i + 1] !== pixels[i + 2]) throw stillColoured();
  }
}
