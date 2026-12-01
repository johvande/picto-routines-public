// Reads a STORED ZIP back for tests (S-33), without inflate: the end record, the central
// directory and each local header are checked, and every entry's bytes are returned.

export interface ReadEntry {
  name: string;
  bytes: Uint8Array;
  crc: number;
  method: number;
}

class ZipReadError extends Error {
  override name = 'ZipReadError';
}

function expectValue(actual: number, expected: number, what: string): void {
  if (actual !== expected) throw new ZipReadError(`${what}: ${actual} is not ${expected}`);
}

export function readZip(zip: Uint8Array): ReadEntry[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const eocd = zip.byteLength - 22;
  expectValue(view.getUint32(eocd, true), 0x06054b50, 'end record');
  const count = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  expectValue(cdOffset + cdSize, eocd, 'central directory end');
  const out: ReadEntry[] = [];
  let p = cdOffset;
  for (let i = 0; i < count; i += 1) {
    expectValue(view.getUint32(p, true), 0x02014b50, 'central header');
    const method = view.getUint16(p + 10, true);
    const crc = view.getUint32(p + 16, true);
    const size = view.getUint32(p + 20, true);
    expectValue(view.getUint32(p + 24, true), size, 'uncompressed size');
    const nameLength = view.getUint16(p + 28, true);
    const extra = view.getUint16(p + 30, true);
    const comment = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = new TextDecoder().decode(zip.subarray(p + 46, p + 46 + nameLength));
    expectValue(view.getUint32(local, true), 0x04034b50, 'local header');
    expectValue(view.getUint32(local + 14, true), crc, 'local CRC');
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    out.push({ name, bytes: zip.slice(start, start + size), crc, method });
    p += 46 + nameLength + extra + comment;
  }
  return out;
}

export async function collect(chunks: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const c of chunks) parts.push(c);
  const out = new Uint8Array(parts.reduce((n, c) => n + c.byteLength, 0));
  let at = 0;
  for (const c of parts) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}
