import { describe, expect, it } from 'vitest';
import { collect, readZip } from './test-support/zip-reader.js';
import { ZIP_MAX_ENTRIES, ZipLimitError, crc32, zipStream, type ZipEntry } from './zip.js';

// The export ZIP (S-33) is read back without any inflate: entries are STORED, so the local
// header, the central directory and the end record are enough (test-support/zip-reader.ts).

async function* from(entries: ZipEntry[]): AsyncGenerator<ZipEntry> {
  for (const e of entries) yield e;
}

const text = (s: string) => new TextEncoder().encode(s);

describe('crc32', () => {
  it('matches the standard check value', () => {
    expect(crc32(text('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });
});

describe('zipStream', () => {
  it('writes STORED entries that read back byte for byte', async () => {
    const pdf = new Uint8Array(70_000).map((_, i) => (i * 31) % 256);
    const entries = [
      { name: 'account.json', bytes: text('{"email":"a@example.org"}') },
      { name: 'pdfs/0b4ad1b6-6f7e-4a83-9d8c-3c1f1d9b5a10.pdf', bytes: pdf },
      { name: 'empty.txt', bytes: new Uint8Array() },
    ];
    const read = readZip(await collect(zipStream(from(entries))));
    expect(read.map((e) => e.name)).toEqual(entries.map((e) => e.name));
    for (const [i, e] of read.entries()) {
      expect(e.method).toBe(0);
      expect(e.bytes).toEqual(entries[i]?.bytes);
      expect(e.crc).toBe(crc32(e.bytes));
    }
  });

  it('writes a valid empty archive', async () => {
    expect(readZip(await collect(zipStream(from([]))))).toEqual([]);
  });

  it('marks names as UTF-8', async () => {
    const zip = await collect(zipStream(from([{ name: 'a.json', bytes: text('{}') }])));
    const view = new DataView(zip.buffer);
    expect(view.getUint16(6, true) & 0x0800).toBe(0x0800);
  });

  it('refuses more entries or bytes than a ZIP without ZIP64 can hold', async () => {
    const many = Array.from({ length: ZIP_MAX_ENTRIES + 1 }, (_, i) => ({
      name: `${i}`,
      bytes: new Uint8Array(),
    }));
    await expect(collect(zipStream(from(many)))).rejects.toBeInstanceOf(ZipLimitError);
    await expect(
      collect(zipStream(from([{ name: 'a', bytes: new Uint8Array(10) }]), { maxBytes: 5 })),
    ).rejects.toBeInstanceOf(ZipLimitError);
  });
});
