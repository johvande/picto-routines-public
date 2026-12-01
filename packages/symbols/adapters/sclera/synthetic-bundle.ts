// Test helper: writes a synthetic stand-in for the Sclera bundle (a flat folder of PNGs
// named by the Dutch word) into a directory. Real Sclera images never enter the repo; the
// tests only need the file names and valid PNG bytes.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** Small 8-bit greyscale PNG, white shape on black like a Sclera picture; differs per seed. */
export function syntheticPng(seed: number, size = 16): Uint8Array {
  const raw = Buffer.alloc((size + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const on = (x * 7 + y * 3 + seed) % 5 === 0;
      raw[y * (size + 1) + 1 + x] = on ? 255 : 0;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Writes one synthetic PNG per file name into `dir` (created when missing). */
export async function writeSyntheticBundle(dir: string, fileNames: Iterable<string>) {
  await mkdir(dir, { recursive: true });
  let seed = 0;
  for (const name of fileNames) await writeFile(join(dir, name), syntheticPng((seed += 1)));
}
