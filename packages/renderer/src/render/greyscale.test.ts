import { deflateSync } from 'node:zlib';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { loadTestLibrary, testPhotoPng } from '../testing/fixture-library.js';
import {
  assertGreyAsset,
  greyLevel,
  greyscaleAsset,
  greyscalePng,
  greyscaleSvg,
  pngChunk,
} from './greyscale.js';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('utf8');
const svg = (body: string) =>
  new TextEncoder().encode(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10">${body}</svg>`,
  );
const hex2 = (n: number) => n.toString(16).padStart(2, '0');
const greyHex = (r: number, g: number, b: number) => `#${hex2(greyLevel(r, g, b)).repeat(3)}`;

/** RGBA pixels of a PNG or SVG, decoded by Skia (@napi-rs/canvas), not by the filter. */
async function pixels(bytes: Uint8Array) {
  const image = await loadImage(Buffer.from(bytes));
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height);
}

function png(
  ihdr: { width: number; height: number; depth: number; type: number; interlace?: number },
  chunks: [string, Buffer][],
  raw: Buffer,
) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(ihdr.width, 0);
  header.writeUInt32BE(ihdr.height, 4);
  header[8] = ihdr.depth;
  header[9] = ihdr.type;
  header[12] = ihdr.interlace ?? 0;
  return new Uint8Array(
    Buffer.concat([
      SIGNATURE,
      pngChunk('IHDR', header),
      ...chunks.map(([type, data]) => pngChunk(type, data)),
      pngChunk('IDAT', deflateSync(raw)),
      pngChunk('IEND', Buffer.alloc(0)),
    ]),
  );
}

/** Chunks of a PNG in file order, read by the test, not by the filter. */
function chunkList(bytes: Uint8Array) {
  const buf = Buffer.from(bytes);
  const chunks: { type: string; data: Buffer }[] = [];
  for (let at = 8; at + 12 <= buf.length;) {
    const length = buf.readUInt32BE(at);
    chunks.push({
      type: buf.toString('latin1', at + 4, at + 8),
      data: buf.subarray(at + 8, at + 8 + length),
    });
    at += 12 + length;
  }
  return chunks;
}
const chunkTypes = (bytes: Uint8Array) => chunkList(bytes).map((c) => c.type);
const chunkData = (bytes: Uint8Array, type: string) =>
  chunkList(bytes).find((c) => c.type === type)?.data;

/** Colour-management chunks with placeholder data (the filter does not read them). */
const MANAGED: [string, Buffer][] = [
  ['cHRM', Buffer.alloc(32, 1)],
  ['gAMA', Buffer.from([0, 0, 0xb1, 0x8f])],
  ['sRGB', Buffer.from([0])],
];
const ICCP: [string, Buffer] = [
  'iCCP',
  Buffer.concat([Buffer.from('tint\0\0', 'latin1'), deflateSync(Buffer.alloc(16))]),
];

describe('greyLevel', () => {
  it('weighs red, green and blue as Rec. 709 luma on the encoded values', () => {
    expect(greyLevel(255, 0, 0)).toBe(54);
    expect(greyLevel(0, 255, 0)).toBe(182);
    expect(greyLevel(0, 0, 255)).toBe(18);
    expect(greyLevel(255, 255, 255)).toBe(255);
    expect(greyLevel(0, 0, 0)).toBe(0);
    expect(greyLevel(0xe9, 0xc4, 0x6a)).toBe(197);
  });
});

describe('greyscaleSvg', () => {
  it('turns hex, rgb() and named colours in attributes into greys', () => {
    const out = text(
      greyscaleSvg(
        svg(
          '<rect fill="#e9c46a" stroke="#1d1d1d"/><circle fill="#f00"/><path fill="red" stroke="rgb(0, 255, 0)"/><g fill="none" stroke="currentColor"/>',
        ),
      ),
    );
    expect(out).toContain(`fill="${greyHex(0xe9, 0xc4, 0x6a)}"`);
    expect(out).toContain(`stroke="${greyHex(0x1d, 0x1d, 0x1d)}"`);
    expect(out).toContain(`<circle fill="${greyHex(255, 0, 0)}"`);
    expect(out).toContain(`<path fill="${greyHex(255, 0, 0)}" stroke="rgb(182, 182, 182)"`);
    expect(out).toContain('fill="none" stroke="currentColor"');
  });

  it('keeps alpha and handles style attributes, <style> rules and gradient stops', () => {
    const out = text(
      greyscaleSvg(
        svg(
          '<style>.a { fill: #0000ff80; stroke:BLUE }</style><rect style="fill: rgba(255, 0, 0, 0.5); opacity: 0.3"/><stop offset="0" stop-color="#00ff00"/>',
        ),
      ),
    );
    expect(out).toContain(`fill: ${greyHex(0, 0, 255)}80;`);
    expect(out).toContain(`stroke:${greyHex(0, 0, 255)} }`);
    expect(out).toContain(`fill: rgba(54, 54, 54, 0.5); opacity: 0.3`);
    expect(out).toContain(`stop-color="${greyHex(0, 255, 0)}"`);
  });

  it('leaves no colour behind: every pixel of a test-profile symbol is grey', async () => {
    const lib = await loadTestLibrary();
    const record = await lib.symbols.get(lib.symbolFor('hygiene.brush-teeth'));
    expect(record.asset.format).toBe('svg');
    const source = await lib.assets.symbolAsset(record.asset.path);
    const before = await pixels(source);
    const after = await pixels(greyscaleSvg(source));
    let coloured = 0;
    for (let i = 0; i < before.data.length; i += 4) {
      const [r = 0, g = 0, b = 0] = before.data.subarray(i, i + 3);
      if (r !== g || g !== b) coloured += 1;
    }
    expect(coloured).toBeGreaterThan(0);
    for (let i = 0; i < after.data.length; i += 4) {
      const [r = 0, g = 0, b = 0] = after.data.subarray(i, i + 3);
      expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(1);
    }
  });

  it('gives the same bytes when run twice (idempotent, deterministic)', () => {
    const once = greyscaleSvg(svg('<rect fill="#e9c46a"/>'));
    expect(text(greyscaleSvg(once))).toBe(text(once));
  });

  it.each<[string, string]>([
    ['an embedded image', '<image href="data:image/png;base64,AAAA"/>'],
    ['an hsl() colour', '<rect fill="hsl(120, 50%, 50%)"/>'],
    ['an unknown colour keyword', '<rect fill="rebeccablue"/>'],
    ['a colour from outside the file', '<rect fill="url(other.svg#g)"/>'],
    [
      'an absolute URL paint with a fallback colour',
      '<rect fill="url(https://x/a.svg#p) #ff0000"/>',
    ],
    [
      'a filter that makes colour (feColorMatrix)',
      '<filter id="f"><feColorMatrix values="1 0 0 0 0.5"/></filter>',
    ],
    [
      'a filter that makes colour (feComponentTransfer)',
      '<filter id="f"><feComponentTransfer/></filter>',
    ],
    ['a filter that makes colour (feTurbulence)', '<filter id="f"><feTurbulence/></filter>'],
    ['a CSS comment that hides a property', '<style>.a { fill/**/: red }</style>'],
    ['an unclosed XML comment', '<rect fill="#000"/><!-- <rect fill="red"/>'],
    ['an element hidden by an XML comment', '<im<!-- x -->age href="data:image/png;base64,AAAA"/>'],
    [
      'an element between comment marks in CDATA and a real comment',
      '<style><![CDATA[<!--]]></style><image href="data:image/png;base64,AAAA"/><!-- -->',
    ],
    [
      'an element between comment marks in a processing instruction and a real comment',
      '<?x <!-- ?><image href="data:image/png;base64,AAAA"/><!-- -->',
    ],
    ...(
      [
        'image',
        'animate',
        'animateColor',
        'set',
        'foreignObject',
        'feImage',
        'feColorMatrix',
        'feComponentTransfer',
        'feTurbulence',
      ] as const
    ).map((name): [string, string] => [
      `a namespaced ${name} (svg:${name})`,
      `<svg:${name} x="0"/>`,
    ]),
    ['a CSS filter in a style attribute', '<rect style="filter: sepia(1)"/>'],
    ['a CSS filter in a style element', '<style>.a { filter:hue-rotate(90deg) }</style>'],
    ['a prefixed CSS filter', '<style>.a { -webkit-filter: sepia(1) }</style>'],
    ['a filter attribute with a CSS function', '<rect filter="hue-rotate(90deg)"/>'],
    ['a filter attribute with a url() and a function', '<rect filter="url(#f) sepia(1)"/>'],
    ['a CSS @import', '<style>@import url(colours.css);</style>'],
    ['an upper-case CSS @import', '<style>@IMPORT "colours.css";</style>'],
    [
      'an xml-stylesheet processing instruction',
      '<?xml-stylesheet type="text/css" href="colours.css"?><rect/>',
    ],
  ])('refuses %s rather than print it in colour', (_, body) => {
    expect(() => greyscaleSvg(svg(body))).toThrow(
      expect.objectContaining({ code: 'bw-unsupported-asset' }),
    );
  });

  it('greys a CSS colour that an XML comment splits from its property', () => {
    const out = text(greyscaleSvg(svg('<style>.a { fill<!--x-->: #ff0000 }</style>')));
    expect(out).not.toContain('#ff0000');
    expect(out).toContain(`fill: ${greyHex(255, 0, 0)}`);
  });

  it('drops XML comments and greys what is around them', () => {
    const out = text(
      greyscaleSvg(svg('<!-- red --><rect fill="red"/><!--\n<rect fill="blue"/>\n-->')),
    );
    expect(out).not.toContain('<!--');
    expect(out).toContain(`<rect fill="${greyHex(255, 0, 0)}"/>`);
    expect(out).not.toContain('blue');
  });

  it('keeps filters that are none or a reference to a filter inside the file', () => {
    const body =
      '<filter id="f"><feGaussianBlur stdDeviation="1"/></filter>' +
      '<rect filter="url(#f)" style="filter: none"/><g filter="none"/>' +
      '<style>.a { filter: url( "#f" ) }</style>';
    const out = text(greyscaleSvg(svg(body)));
    expect(out).toContain('<rect filter="url(#f)" style="filter: none"/><g filter="none"/>');
    expect(out).toContain('filter: url( "#f" )');
  });

  it('names no SVG content when it refuses', () => {
    const error = (() => {
      try {
        greyscaleSvg(svg('<rect style="filter: sepia(1)" id="Tanden-poetsen"/>'));
      } catch (e) {
        return e as Error;
      }
      throw new Error('not refused');
    })();
    expect(error).toMatchObject({ code: 'bw-unsupported-asset' });
    expect(error.message).not.toContain('sepia');
    expect(error.message).not.toContain('Tanden');
  });

  it('greys an attribute value that spans lines', () => {
    const out = text(greyscaleSvg(svg('<rect fill="\n  #ff0000\n"/>')));
    expect(out).not.toContain('#ff0000');
    expect(out).toContain(greyHex(255, 0, 0));
  });

  it('refuses bytes that are not UTF-8 with the bw error code', () => {
    expect(() => greyscaleSvg(new Uint8Array([0x3c, 0xff, 0xfe]))).toThrow(
      expect.objectContaining({ code: 'bw-unsupported-asset' }),
    );
  });

  it('keeps references to gradients inside the file', () => {
    expect(text(greyscaleSvg(svg('<rect fill="url(#g)"/>')))).toContain('fill="url(#g)"');
  });
});

describe('greyscalePng', () => {
  it('turns an RGB photo grey, pixel by pixel', async () => {
    const seed = 7;
    const out = greyscalePng(testPhotoPng(seed));
    const { data, width, height } = await pixels(out);
    for (let i = 0; i < data.length; i += 4) {
      expect(data[i]).toBe(data[i + 1]);
      expect(data[i + 1]).toBe(data[i + 2]);
    }
    const centre = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
    const fill = [(seed * 71) % 200, (seed * 113) % 200, (seed * 151) % 200] as const;
    expect(data[centre]).toBe(greyLevel(...fill));
    expect(data[0]).toBe(235);
  });

  it('undoes every PNG row filter: matches greyLevel of a Skia-encoded RGBA gradient', async () => {
    const canvas = createCanvas(40, 30);
    const context = canvas.getContext('2d');
    for (let y = 0; y < 30; y++) {
      for (let x = 0; x < 40; x++) {
        context.fillStyle = `rgba(${x * 6}, ${y * 8}, ${(x * y) % 255}, ${0.4 + (x % 3) * 0.3})`;
        context.fillRect(x, y, 1, 1);
      }
    }
    const source = await canvas.encode('png');
    const before = await pixels(source);
    const after = await pixels(greyscalePng(source));
    for (let i = 0; i < before.data.length; i += 4) {
      const [r = 0, g = 0, b = 0, a = 0] = before.data.subarray(i, i + 4);
      expect(after.data[i + 3]).toBe(a);
      if (a === 255) expect(after.data[i]).toBe(greyLevel(r, g, b));
      expect(after.data[i]).toBe(after.data[i + 1]);
      expect(after.data[i + 1]).toBe(after.data[i + 2]);
    }
  });

  it('greys the palette of an indexed PNG and keeps the indices', async () => {
    const palette = Buffer.from([255, 0, 0, 0, 0, 255]);
    const raw = Buffer.from([0, 0x0f, 0, 0xf0]); // 2 rows of 4 pixels at 1 bit
    const out = greyscalePng(
      png({ width: 4, height: 2, depth: 1, type: 3 }, [['PLTE', palette]], raw),
    );
    const { data } = await pixels(out);
    expect([...data.subarray(0, 4)]).toEqual([54, 54, 54, 255]);
    expect([...data.subarray(16, 20)]).toEqual([18, 18, 18, 255]);
  });

  it('passes greyscale PNGs without colour management through unchanged', () => {
    const grey = png({ width: 2, height: 1, depth: 8, type: 0 }, [], Buffer.from([0, 10, 200]));
    expect(greyscalePng(grey)).toEqual(grey);
  });

  it.each<[string, number, [string, Buffer][], Buffer]>([
    ['grey with cHRM, gAMA and sRGB', 0, [...MANAGED], Buffer.from([0, 10, 200])],
    ['grey with iCCP', 0, [ICCP], Buffer.from([0, 10, 200])],
    [
      'grey with alpha, cHRM and a text chunk',
      4,
      [MANAGED[0] as [string, Buffer], ['tEXt', Buffer.from('a\0b', 'latin1')]],
      Buffer.from([0, 10, 255, 200, 255]),
    ],
  ])('drops colour management from a %s PNG and keeps the image', async (_, type, chunks, raw) => {
    const input = png({ width: 2, height: 1, depth: 8, type }, chunks, raw);
    const out = greyscalePng(input);
    const types = chunkTypes(out);
    for (const t of ['iCCP', 'sRGB', 'gAMA', 'cHRM']) expect(types).not.toContain(t);
    expect(types).toEqual(chunkTypes(input).filter((t) => !/^(iCCP|sRGB|gAMA|cHRM)$/u.test(t)));
    const { data } = await pixels(out);
    expect([data[0], data[4]]).toEqual([10, 200]);
  });

  it('keeps the tRNS colour key of a grey PNG while dropping cHRM', () => {
    const trns: [string, Buffer] = ['tRNS', Buffer.from([0, 10])];
    const input = png(
      { width: 2, height: 1, depth: 8, type: 0 },
      [MANAGED[0] as [string, Buffer], trns],
      Buffer.from([0, 10, 200]),
    );
    const out = greyscalePng(input);
    expect(chunkTypes(out)).toEqual(['IHDR', 'tRNS', 'IDAT', 'IEND']);
    expect(chunkData(out, 'tRNS')).toEqual(trns[1]);
  });

  it.each([
    ['interlaced', { width: 1, height: 1, depth: 8, type: 2, interlace: 1 }, []],
    ['16-bit', { width: 1, height: 1, depth: 16, type: 2 }, []],
    [
      'RGB with a transparent colour key',
      { width: 1, height: 1, depth: 8, type: 2 },
      [['tRNS', Buffer.alloc(6)]],
    ],
  ] as const)('refuses an %s RGB PNG rather than print it in colour', (_, ihdr, chunks) => {
    const input = png(ihdr, chunks as unknown as [string, Buffer][], Buffer.alloc(8));
    expect(() => greyscalePng(input)).toThrow(
      expect.objectContaining({ code: 'bw-unsupported-asset' }),
    );
  });

  it('refuses an RGB PNG with corrupt image data with the bw error code', () => {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(1, 0);
    header.writeUInt32BE(1, 4);
    header[8] = 8;
    header[9] = 2;
    const corrupt = Buffer.concat([
      SIGNATURE,
      pngChunk('IHDR', header),
      pngChunk('IDAT', Buffer.from([1, 2, 3, 4])),
      pngChunk('IEND', Buffer.alloc(0)),
    ]);
    expect(() => greyscalePng(new Uint8Array(corrupt))).toThrow(
      expect.objectContaining({ code: 'bw-unsupported-asset' }),
    );
  });

  it('refuses bytes that are not a PNG', () => {
    expect(() => greyscalePng(new Uint8Array([1, 2, 3]))).toThrow(
      expect.objectContaining({ code: 'bw-unsupported-asset' }),
    );
  });
});

describe('assertGreyAsset', () => {
  const refused = expect.objectContaining({ code: 'bw-unsupported-asset' });
  const grey1x1 = (chunks: [string, Buffer][]) =>
    png({ width: 1, height: 1, depth: 8, type: 0 }, chunks, Buffer.from([0, 9]));

  it('accepts grey SVG colours in any syntax and refuses a coloured one', () => {
    expect(() =>
      assertGreyAsset(svg('<rect fill="#FFF" stroke="rgb(50%,50%,50%)"/><g fill="grey"/>'), 'svg'),
    ).not.toThrow();
    expect(() => assertGreyAsset(svg('<rect style="stroke: #010000"/>'), 'svg')).toThrow(refused);
    expect(() => assertGreyAsset(svg('<image href="x.png"/>'), 'svg')).toThrow(refused);
  });

  it('checks every palette entry of an indexed PNG', () => {
    const raw = Buffer.from([0, 0]);
    const indexed = (palette: number[]) =>
      png({ width: 1, height: 1, depth: 8, type: 3 }, [['PLTE', Buffer.from(palette)]], raw);
    expect(() => assertGreyAsset(indexed([0, 0, 0, 7, 7, 7]), 'png')).not.toThrow();
    expect(() => assertGreyAsset(indexed([0, 0, 0, 7, 7, 8]), 'png')).toThrow(refused);
  });

  it('accepts a grey PNG and refuses one whose profile or primaries can tint it', () => {
    expect(() =>
      assertGreyAsset(grey1x1([['gAMA', Buffer.from([0, 0, 0xb1, 0x8f])]]), 'png'),
    ).not.toThrow();
    expect(() => assertGreyAsset(grey1x1([['cHRM', Buffer.alloc(32, 1)]]), 'png')).toThrow(refused);
    expect(() => assertGreyAsset(grey1x1([ICCP]), 'png')).toThrow(refused);
  });
});

describe('greyscaleAsset', () => {
  it('picks the filter by format', () => {
    expect(text(greyscaleAsset(svg('<rect fill="#f00"/>'), 'svg'))).toContain(greyHex(255, 0, 0));
    const out = greyscaleAsset(testPhotoPng(1), 'png');
    expect(Buffer.from(out.subarray(0, 8))).toEqual(SIGNATURE);
  });
});
