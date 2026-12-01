import { createHash } from 'node:crypto';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { Routine, SymbolMetadataRecord } from '@picto/schema';
import type { SymbolLibrary } from '@picto/symbols';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadExample } from '../testing/examples.js';
import { loadTestLibrary, testPhotoPng, type TestLibrary } from '../testing/fixture-library.js';
import type { RenderAssets } from './assets.js';
import { BwNotAllowedError } from './errors.js';
import { greyscalePng, greyscaleSvg } from './greyscale.js';
import { rasterisePdf } from '../testing/raster.js';
import { createTypstEngine } from '../typst/engine.js';
import { buildRenderModel } from './model.js';
import { createRenderer } from './renderer.js';

let lib: TestLibrary;
let ochtend: Routine;

beforeAll(async () => {
  lib = await loadTestLibrary();
  ochtend = lib.rebind(await loadExample('nl-BE-ochtend.routine.json'));
});

const bw = (routine: Routine): Routine => ({
  ...routine,
  layout: { ...routine.layout, options: { ...routine.layout.options, colourMode: 'bw' } },
});

/** The test library with every symbol record changed by `edit`. */
function library(edit: (r: SymbolMetadataRecord) => SymbolMetadataRecord): SymbolLibrary {
  return {
    get: async (ref) => edit(await lib.symbols.get(ref)),
    conceptsFor: (ref) => lib.symbols.conceptsFor(ref),
    symbolsFor: (conceptId, set) => lib.symbols.symbolsFor(conceptId, set),
    attribution: (refs) => lib.symbols.attribution(refs),
  };
}

/** The test assets plus extra files by path. */
function assets(extra: Map<string, Uint8Array>): RenderAssets {
  return {
    symbolAsset: async (path) => extra.get(path) ?? lib.assets.symbolAsset(path),
    photo: (id) => lib.assets.photo(id),
  };
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

const svgText = (files: Map<string, Uint8Array>) =>
  [...files.values()].map((b) => Buffer.from(b).toString('utf8'));

/**
 * Largest channel spread of a rasterised page, and the pixel rows with a spread over 2
 * (coloured, not anti-aliased grey).
 */
async function colourSpread(png: Buffer) {
  const image = await loadImage(png);
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const { data, width } = context.getImageData(0, 0, image.width, image.height);
  let max = 0;
  let y0 = Infinity;
  let y1 = -1;
  for (let i = 0; i < data.length; i += 4) {
    const [r = 0, g = 0, b = 0] = data.subarray(i, i + 3);
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    max = Math.max(max, spread);
    if (spread > 2) {
      const y = Math.floor(i / 4 / width);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  return { max, y0, y1 };
}

describe('Renderer.render in bw', () => {
  it('prints a page with no coloured pixel, and passes photo warnings on', async () => {
    const engine = await createTypstEngine();
    try {
      const renderer = createRenderer({ ...lib, engine });
      const colour = await rasterisePdf((await renderer.render(ochtend)).pdf, 50);
      const grey = await renderer.render(bw(ochtend));
      expect(grey.warnings).toEqual([]);
      const pages = await rasterisePdf(grey.pdf, 50);
      const spread = async (png: Buffer) => (await colourSpread(png)).max;
      expect(await spread(colour[0] ?? Buffer.alloc(0))).toBeGreaterThan(50);
      for (const page of pages) expect(await spread(page)).toBeLessThanOrEqual(2);

      lib.photos.set('photo-2', testPhotoPng(5));
      const [first, ...rest] = ochtend.steps;
      if (!first) throw new Error('no step');
      const steps = [{ ...first, symbol: { kind: 'photo', photoId: 'photo-2' } }, ...rest];
      const withPhoto = await renderer.render(bw({ ...ochtend, steps: steps as Routine['steps'] }));
      expect(withPhoto.warnings).toEqual([{ code: 'photo-in-colour', stepId: first.id }]);
      // S18-5: the photo prints in colour, and it is the only colour on the page: every
      // coloured pixel lies in the photo step's row (the strip reports rows, step 1 first).
      const [photoPage, ...otherPages] = await rasterisePdf(withPhoto.pdf, 50);
      const row = withPhoto.layout[0]?.rows[0];
      if (!photoPage || !row) throw new Error('no photo page');
      const found = await colourSpread(photoPage);
      // testPhotoPng(5) fills with rgb(155, 165, 155): a spread of 10.
      expect(found.max).toBeGreaterThan(2);
      const pxPerMm = 50 / 25.4;
      expect(found.y0).toBeGreaterThanOrEqual(Math.floor(row.top * pxPerMm));
      expect(found.y1).toBeLessThanOrEqual(Math.ceil(row.bottom * pxPerMm));
      for (const page of otherPages) expect(await spread(page)).toBeLessThanOrEqual(2);
    } finally {
      engine.close();
    }
  });
});

describe('colourMode bw', () => {
  it('greys the symbols of a set whose licence allows modification (fixture set)', async () => {
    const colour = await buildRenderModel(ochtend, lib);
    const grey = await buildRenderModel(bw(ochtend), lib);
    expect(grey.files.size).toBe(colour.files.size);
    const expected = [...colour.files.values()].map((b) => Buffer.from(greyscaleSvg(b)).toString());
    expect(svgText(grey.files).sort()).toEqual(expected.sort());
    for (const text of svgText(grey.files)) {
      for (const [, hex] of text.matchAll(/#([0-9a-f]{6})/gu)) {
        expect(hex?.slice(0, 2).repeat(3)).toBe(hex);
      }
    }
    expect(grey.warnings).toEqual([]);
  });

  it('leaves colour mode untouched', async () => {
    const colour = await buildRenderModel(ochtend, lib);
    const explicit = await buildRenderModel(
      {
        ...ochtend,
        layout: { ...ochtend.layout, options: { ...ochtend.layout.options, colourMode: 'colour' } },
      },
      lib,
    );
    expect([...explicit.files.keys()]).toEqual([...colour.files.keys()]);
  });

  /** Every step's symbol with a bw variant at `bw/<symbolId>.<ext>` holding `bytes`. */
  const withVariant = (bytes: Uint8Array, ext: 'svg' | 'png') =>
    buildRenderModel(bw(ochtend), {
      symbols: library((r) => ({
        ...r,
        licence: { ...r.licence, modificationAllowed: false },
        asset: { ...r.asset, bwVariantPath: `bw/${r.symbolId}.${ext}` },
      })),
      assets: {
        ...lib.assets,
        symbolAsset: async (path) =>
          path.startsWith('bw/') ? bytes : lib.assets.symbolAsset(path),
      },
    });

  it("uses the set's own black-and-white variant and does not filter it", async () => {
    // rgb(50%...) and grey would change if filtered; they are grey already.
    const variant = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect fill="#FFF" stroke="rgb(50%, 50%, 50%)"/><circle fill="grey"/></svg>',
    );
    const model = await withVariant(variant, 'svg');
    expect(svgText(model.files)).toEqual([Buffer.from(variant).toString()]);
  });

  it('refuses a black-and-white variant that still has colour (SVG)', async () => {
    const variant = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect fill="#ff0000"/></svg>',
    );
    await expect(withVariant(variant, 'svg')).rejects.toMatchObject({
      code: 'bw-unsupported-asset',
    });
  });

  it('uses a grey PNG variant and refuses a PNG variant with colour', async () => {
    const grey = greyscalePng(testPhotoPng(4));
    const model = await withVariant(grey, 'png');
    expect([...model.files.values()]).toEqual([grey]);
    await expect(withVariant(testPhotoPng(4), 'png')).rejects.toMatchObject({
      code: 'bw-unsupported-asset',
    });
  });

  it('prefers the variant over an asset tagged black-and-white (template-spec 3a order)', async () => {
    const variant = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect fill="#000000"/></svg>',
    );
    const model = await buildRenderModel(bw(ochtend), {
      symbols: library((r) => ({
        ...r,
        tags: { ...r.tags, colour: 'bw' },
        asset: { ...r.asset, bwVariantPath: 'bw/one.svg' },
      })),
      assets: assets(new Map([['bw/one.svg', variant]])),
    });
    expect(svgText(model.files)).toEqual([Buffer.from(variant).toString()]);
  });

  it('refuses a variant path that is neither SVG nor PNG', async () => {
    await expect(
      buildRenderModel(bw(ochtend), {
        symbols: library((r) => ({ ...r, asset: { ...r.asset, bwVariantPath: 'bw/x.gif' } })),
        assets: assets(new Map([['bw/x.gif', new Uint8Array([1])]])),
      }),
    ).rejects.toMatchObject({ code: 'bw-unsupported-asset' });
  });

  /** Every step's symbol tagged black-and-white, with `bytes` as its (checked) asset. */
  const taggedBw = (bytes: Uint8Array) =>
    buildRenderModel(bw(ochtend), {
      symbols: library((r) => ({
        ...r,
        licence: { ...r.licence, modificationAllowed: false },
        tags: { ...r.tags, colour: 'bw' },
        asset: { ...r.asset, path: 'bw/tagged.svg', sha256: sha256(bytes) },
      })),
      assets: assets(new Map([['bw/tagged.svg', bytes]])),
    });

  it('prints a symbol tagged black-and-white as it is, even without modification rights', async () => {
    const grey = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect fill="black" stroke="#1d1d1d"/></svg>',
    );
    const model = await taggedBw(grey);
    expect(svgText(model.files)).toEqual([Buffer.from(grey).toString()]);
  });

  it('refuses a symbol tagged black-and-white that still has colour', async () => {
    const colour = await buildRenderModel(ochtend, lib);
    const coloured = [...colour.files.values()][0] ?? new Uint8Array();
    await expect(taggedBw(coloured)).rejects.toMatchObject({ code: 'bw-unsupported-asset' });
  });

  it.each([
    ['forbids', false],
    ['does not say whether it allows', undefined],
  ])(
    'refuses bw for a set whose licence %s modification, naming set IDs only',
    async (_, allowed) => {
      const symbols = library((r) => {
        const licence = { ...r.licence };
        delete licence.modificationAllowed;
        return {
          ...r,
          licence: allowed === undefined ? licence : { ...licence, modificationAllowed: allowed },
        };
      });
      const error = await buildRenderModel(bw(ochtend), { symbols, assets: lib.assets }).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(BwNotAllowedError);
      expect(error).toMatchObject({ code: 'bw-not-allowed', setIds: [lib.set.setId] });
      expect((error as Error).message).not.toContain('Tanden');
    },
  );

  it('prints photos as uploaded and warns per photo step', async () => {
    lib.photos.set('photo-1', testPhotoPng(3));
    const [first, ...rest] = ochtend.steps;
    if (!first) throw new Error('no step');
    const steps = [{ ...first, symbol: { kind: 'photo', photoId: 'photo-1' } }, ...rest];
    const routine = { ...ochtend, steps: steps as Routine['steps'] };
    const colour = await buildRenderModel(routine, lib);
    const grey = await buildRenderModel(bw(routine), lib);
    const photoPath = [...colour.files].find(([, b]) => b[0] === 0x89)?.[0];
    expect(photoPath).toBeDefined();
    expect(grey.files.get(photoPath ?? '')).toEqual(colour.files.get(photoPath ?? ''));
    expect(grey.warnings).toEqual([{ code: 'photo-in-colour', stepId: first.id }]);
    expect(colour.warnings).toEqual([]);
  });
});
