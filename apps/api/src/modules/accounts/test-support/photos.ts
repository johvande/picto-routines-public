// Test photos built by hand (S-26): only the structure the photo checks read has to be right.
import { crc32, deflateSync } from 'node:zlib';

const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};

/** One PNG chunk with its CRC. */
export function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.from(type, 'latin1');
  return Buffer.concat([u32(data.length), head, data, u32(crc32(Buffer.concat([head, data])))]);
}

/** An RGB PNG of `width` by `height` black pixels, with `extra` chunks after IHDR. */
export function testPng(width = 32, height = 32, extra: Buffer[] = []): Buffer {
  const ihdr = Buffer.concat([u32(width), u32(height), Buffer.from([8, 2, 0, 0, 0])]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    ...extra,
    pngChunk('IDAT', deflateSync(Buffer.alloc((width * 3 + 1) * height))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A 32 by 32 PNG with a text chunk that must never be stored. */
export const pngWithText = (text = 'Comment\0home address') =>
  testPng(32, 32, [pngChunk('tEXt', Buffer.from(text, 'latin1'))]);
