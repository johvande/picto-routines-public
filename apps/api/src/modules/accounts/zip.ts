// A minimal ZIP writer for export-my-data (S-33): STORED entries only (no compression; PDFs
// and JPEG photos are compressed already), CRC-32, no ZIP64, no data descriptors. Entries
// arrive one at a time and each is written as soon as it arrives, so the writer holds one
// entry plus the central directory, not the whole archive. No dependency (operator rule for S-33).

export interface ZipEntry {
  /** Path inside the archive; ASCII in this app (IDs), written as UTF-8 with flag bit 11. */
  name: string;
  bytes: Uint8Array;
}

/** Without ZIP64 an archive holds at most 65 535 entries and 4 GiB. */
export const ZIP_MAX_ENTRIES = 0xffff;
const ZIP32_MAX_BYTES = 0xffffffff;

/** The archive would be larger than the limit, or than a ZIP without ZIP64 can hold. */
export class ZipLimitError extends Error {
  override name = 'ZipLimitError';
  constructor() {
    super('zip-limit');
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 (IEEE 802.3), as ZIP uses it. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// 1980-01-01 00:00, the earliest DOS time: the archive does not depend on the clock.
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
const UTF8_FLAG = 0x0800;
const VERSION = 20;

function header(size: number, fill: (view: DataView) => void): Uint8Array {
  const bytes = new Uint8Array(size);
  fill(new DataView(bytes.buffer));
  return bytes;
}

/**
 * The ZIP of `entries`, as chunks. Throws ZipLimitError (before the offending entry is
 * written) past ZIP_MAX_ENTRIES entries or `maxBytes` (default: the 4 GiB ZIP limit).
 */
export async function* zipStream(
  entries: AsyncIterable<ZipEntry>,
  options: { maxBytes?: number } = {},
): AsyncGenerator<Uint8Array> {
  const maxBytes = Math.min(options.maxBytes ?? ZIP32_MAX_BYTES, ZIP32_MAX_BYTES);
  const central: Uint8Array[] = [];
  let offset = 0;
  let count = 0;
  for await (const entry of entries) {
    const name = new TextEncoder().encode(entry.name);
    const size = entry.bytes.byteLength;
    count += 1;
    if (count > ZIP_MAX_ENTRIES || offset + 30 + name.byteLength + size > maxBytes) {
      throw new ZipLimitError();
    }
    const crc = crc32(entry.bytes);
    const local = header(30, (v) => {
      v.setUint32(0, 0x04034b50, true);
      v.setUint16(4, VERSION, true);
      v.setUint16(6, UTF8_FLAG, true);
      v.setUint16(8, 0, true);
      v.setUint16(10, DOS_TIME, true);
      v.setUint16(12, DOS_DATE, true);
      v.setUint32(14, crc, true);
      v.setUint32(18, size, true);
      v.setUint32(22, size, true);
      v.setUint16(26, name.byteLength, true);
      v.setUint16(28, 0, true);
    });
    const at = offset;
    central.push(
      header(46, (v) => {
        v.setUint32(0, 0x02014b50, true);
        v.setUint16(4, VERSION, true);
        v.setUint16(6, VERSION, true);
        v.setUint16(8, UTF8_FLAG, true);
        v.setUint16(10, 0, true);
        v.setUint16(12, DOS_TIME, true);
        v.setUint16(14, DOS_DATE, true);
        v.setUint32(16, crc, true);
        v.setUint32(20, size, true);
        v.setUint32(24, size, true);
        v.setUint16(28, name.byteLength, true);
        // Extra, comment, disk, internal and external attributes stay 0.
        v.setUint32(42, at, true);
      }),
      name,
    );
    yield local;
    yield name;
    yield entry.bytes;
    offset += 30 + name.byteLength + size;
  }
  const cdSize = central.reduce((n, c) => n + c.byteLength, 0);
  if (offset + cdSize + 22 > maxBytes) throw new ZipLimitError();
  for (const c of central) yield c;
  yield header(22, (v) => {
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, count, true);
    v.setUint16(10, count, true);
    v.setUint32(12, cdSize, true);
    v.setUint32(16, offset, true);
  });
}
