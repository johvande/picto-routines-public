// S-14 renderer spike: one render model fed to both engines, so the comparison
// measures the engines and not two different inputs.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { validateRoutine, type Routine } from '@picto/schema';

const require = createRequire(import.meta.url);

export const SPIKE_DIR = dirname(fileURLToPath(import.meta.url));
export const EXAMPLES_DIR = join(SPIKE_DIR, '../../schema/examples');

/** Examples the spike renders. Greek and Bulgarian are forced onto vertical-strip A4. */
export const SPIKE_EXAMPLES = [
  'nl-BE-ochtend.routine.json',
  'el-GR-smoke-test.routine.json',
  'bg-BG-smoke-test.routine.json',
] as const;
export type SpikeExample = (typeof SPIKE_EXAMPLES)[number];

/** Fixed fallback when a routine has no `updatedAt`, so metadata never uses the clock. */
const FALLBACK_TIMESTAMP = '2026-01-01T00:00:00Z';

/** Noto Sans from a pnpm package (OFL-1.1). The real font pick is S-15. */
export const FONT_FAMILY = 'Noto Sans';
export const FONT_FILES = {
  regular: require.resolve('@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf'),
  bold: require.resolve('@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf'),
} as const;

export interface RenderStep {
  id: string;
  label: string;
  time: string | null;
  /** File name of the fixture PNG for this step. */
  image: string;
}

/** Engine-neutral input for the vertical-strip spike template. */
export interface RenderModel {
  title: string;
  locale: string;
  paper: { widthMm: number; heightMm: number };
  marginMm: number;
  options: { doneBox: boolean; cutLines: boolean; showTimes: boolean };
  steps: RenderStep[];
  footer: string;
  /** ISO timestamp used for PDF creation date metadata. */
  timestamp: string;
}

export async function loadRoutine(example: SpikeExample): Promise<Routine> {
  const data: unknown = JSON.parse(await readFile(join(EXAMPLES_DIR, example), 'utf8'));
  const result = validateRoutine(data);
  if (!result.ok) throw new Error(`${example}: invalid routine`);
  return result.value;
}

/**
 * Maps a routine onto the vertical-strip model on A4 portrait. Symbols are fixture
 * PNGs: no Sclera assets are used while the rights holder is unverified (C4, Q1).
 */
export function toRenderModel(routine: Routine): RenderModel {
  const options = routine.layout.options ?? {};
  return {
    title: routine.title.normalize('NFC'),
    locale: routine.locale,
    paper: { widthMm: 210, heightMm: 297 },
    marginMm: 10,
    options: {
      doneBox: options.doneBox ?? true,
      cutLines: options.cutLines ?? false,
      showTimes: options.showTimes ?? true,
    },
    steps: routine.steps.map((step, index) => ({
      id: step.id,
      label: step.label.normalize('NFC'),
      time: step.time ?? null,
      image: `step-${index + 1}.png`,
    })),
    footer: 'picto-routines spike | Symbols: fixture placeholders, no Sclera assets (PIC-08)',
    timestamp: routine.updatedAt ?? FALLBACK_TIMESTAMP,
  };
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** Pixel size of the fixture symbols, close to typical pictogram PNGs (UNVERIFIED for Sclera). */
export const FIXTURE_PX = 500;

/**
 * Deterministic RGB PNG standing in for a symbol: white square, dark ring and a
 * filled disc whose size and colour vary per step, so no two images are identical.
 */
export function fixturePng(seed: number): Buffer {
  const size = FIXTURE_PX;
  const centre = size / 2;
  const discRadius = 60 + ((seed * 37) % 120);
  const fill = [(seed * 71) % 200, (seed * 113) % 200, (seed * 151) % 200] as const;
  const row = 1 + size * 3;
  const raw = Buffer.alloc(row * size);
  for (let y = 0; y < size; y++) {
    raw[y * row] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - centre, y - centre);
      const ring = d > 210 && d < 225;
      const disc = d < discRadius;
      const px = y * row + 1 + x * 3;
      const rgb = ring ? [40, 40, 40] : disc ? fill : [255, 255, 255];
      raw[px] = rgb[0] ?? 255;
      raw[px + 1] = rgb[1] ?? 255;
      raw[px + 2] = rgb[2] ?? 255;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // colour type: RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Fixture images keyed by the file names in the model. */
export function fixtureImages(model: RenderModel): Map<string, Buffer> {
  return new Map(model.steps.map((step, index) => [step.image, fixturePng(index + 1)]));
}
