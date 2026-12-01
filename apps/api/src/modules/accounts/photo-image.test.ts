import { describe, expect, it } from 'vitest';
import { PHOTO_SIDE_PX, inspectPhoto } from './photo-image.js';
import { pngChunk as chunk, testPng as png } from './test-support/photos.js';

const segment = (marker: number, data: Buffer) =>
  Buffer.concat([
    Buffer.from([0xff, marker]),
    Buffer.from([(data.length + 2) >> 8, (data.length + 2) & 0xff]),
    data,
  ]);

function jpeg(width: number, height: number, extra: Buffer[] = []): Uint8Array {
  const sof = Buffer.from([8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')),
    ...extra,
    segment(0xdb, Buffer.alloc(65, 1)),
    segment(0xc0, sof),
    segment(0xc4, Buffer.alloc(20, 2)),
    segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
    // Entropy-coded data with a stuffed 0xFF00 and a restart marker, then EOI.
    Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56]),
    Buffer.from([0xff, 0xd9]),
  ]);
}

const has = (bytes: Uint8Array, text: string) =>
  Buffer.from(bytes).includes(Buffer.from(text, 'latin1'));

describe('inspectPhoto', () => {
  it('accepts a PNG and reads its size', () => {
    const out = inspectPhoto(png(40, 30), 'image/png');
    expect(out).toMatchObject({ format: 'png', contentType: 'image/png', width: 40, height: 30 });
  });

  it('drops PNG text and time chunks, keeps the image chunks', () => {
    const input = png(20, 20, [
      chunk('tEXt', Buffer.from('Comment\0our street 12', 'latin1')),
      chunk('eXIf', Buffer.from('GPSLatitude', 'latin1')),
      chunk('tIME', Buffer.alloc(7)),
      chunk('sRGB', Buffer.from([0])),
    ]);
    const out = inspectPhoto(input, 'image/png');
    if (!('bytes' in out)) throw new Error(out.refused);
    expect(has(out.bytes, 'our street')).toBe(false);
    expect(has(out.bytes, 'GPSLatitude')).toBe(false);
    expect(has(out.bytes, 'tIME')).toBe(false);
    expect(has(out.bytes, 'sRGB')).toBe(true);
    expect(has(out.bytes, 'IDAT')).toBe(true);
    expect(has(out.bytes, 'IEND')).toBe(true);
  });

  it('accepts a JPEG, reads its size and drops Exif, XMP and comments', () => {
    const input = jpeg(64, 48, [
      segment(0xe1, Buffer.from('Exif\0\0GPSLatitude', 'latin1')),
      segment(0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>', 'latin1')),
      segment(0xfe, Buffer.from('taken at grandma', 'latin1')),
      segment(0xee, Buffer.from('Adobe\0\x64\0\0\0\0\x01', 'latin1')),
    ]);
    const out = inspectPhoto(input, 'image/jpeg');
    if (!('bytes' in out)) throw new Error(out.refused);
    expect(out).toMatchObject({ format: 'jpg', contentType: 'image/jpeg', width: 64, height: 48 });
    expect(has(out.bytes, 'GPSLatitude')).toBe(false);
    expect(has(out.bytes, 'xmpmeta')).toBe(false);
    expect(has(out.bytes, 'grandma')).toBe(false);
    expect(has(out.bytes, 'JFIF')).toBe(true);
    expect(has(out.bytes, 'Adobe')).toBe(true);
    // The scan data, with its stuffed byte and restart marker, and EOI are kept as they were.
    const tail = Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xd9]);
    expect(Buffer.from(out.bytes).subarray(-tail.length)).toEqual(tail);
  });

  it('drops COM and Exif segments after the scan, keeps the scan bytes and EOI', () => {
    const whole = Buffer.from(jpeg(64, 48));
    const eoi = whole.length - 2;
    const input = Buffer.concat([
      whole.subarray(0, eoi),
      segment(0xfe, Buffer.from('taken at grandma', 'latin1')),
      segment(0xe1, Buffer.from('Exif\0\0GPSLatitude', 'latin1')),
      whole.subarray(eoi),
    ]);
    const out = inspectPhoto(input, 'image/jpeg');
    if (!('bytes' in out)) throw new Error(out.refused);
    expect(Buffer.from(out.bytes)).toEqual(whole);
  });

  it('keeps the tables and scans of a progressive JPEG, drops metadata between scans', () => {
    const whole = Buffer.from(jpeg(64, 48));
    const eoi = whole.length - 2;
    const secondScan = Buffer.concat([
      segment(0xc4, Buffer.alloc(20, 3)),
      segment(0xda, Buffer.from([1, 1, 0, 1, 63, 0])),
      Buffer.from([0x78, 0xff, 0x00, 0xff, 0xd7, 0x9a]),
    ]);
    const input = Buffer.concat([
      whole.subarray(0, eoi),
      segment(0xe1, Buffer.from('Exif\0\0GPSLatitude', 'latin1')),
      secondScan,
      segment(0xfe, Buffer.from('taken at grandma', 'latin1')),
      whole.subarray(eoi),
    ]);
    const out = inspectPhoto(input, 'image/jpeg');
    if (!('bytes' in out)) throw new Error(out.refused);
    expect(Buffer.from(out.bytes)).toEqual(
      Buffer.concat([whole.subarray(0, eoi), secondScan, whole.subarray(eoi)]),
    );
  });

  it('drops bytes after EOI', () => {
    const whole = Buffer.from(jpeg(64, 48));
    const input = Buffer.concat([whole, Buffer.from('GPSLatitude', 'latin1')]);
    const out = inspectPhoto(input, 'image/jpeg');
    if (!('bytes' in out)) throw new Error(out.refused);
    expect(Buffer.from(out.bytes)).toEqual(whole);
  });

  it('refuses a JPEG whose scan has no EOI', () => {
    const whole = Buffer.from(jpeg(64, 48));
    expect(inspectPhoto(whole.subarray(0, whole.length - 2), 'image/jpeg')).toEqual({
      refused: 'unsupported-image',
    });
    const withComment = Buffer.concat([
      whole.subarray(0, whole.length - 2),
      segment(0xfe, Buffer.from('taken at grandma', 'latin1')),
    ]);
    expect(inspectPhoto(withComment, 'image/jpeg')).toEqual({ refused: 'unsupported-image' });
  });

  it('drops an APP0 with a JFXX or JFIF thumbnail, keeps the plain JFIF APP0', () => {
    const plain = Buffer.from(jpeg(64, 48));
    const input = jpeg(64, 48, [
      segment(0xe0, Buffer.concat([Buffer.from('JFXX\0\x13', 'latin1'), Buffer.alloc(30, 7)])),
      segment(
        0xe0,
        Buffer.concat([
          Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\x02\x02', 'latin1'),
          Buffer.alloc(2 * 2 * 3, 9),
        ]),
      ),
    ]);
    const out = inspectPhoto(input, 'image/jpeg');
    if (!('bytes' in out)) throw new Error(out.refused);
    expect(has(out.bytes, 'JFXX')).toBe(false);
    expect(Buffer.from(out.bytes)).toEqual(plain);
  });

  it('drops the PNG iCCP chunk, keeps the other chunks and their CRCs', () => {
    const iccp = chunk(
      'iCCP',
      Buffer.concat([Buffer.from('Camera\0\0', 'latin1'), Buffer.alloc(8)]),
    );
    const srgb = chunk('sRGB', Buffer.from([0]));
    const out = inspectPhoto(png(20, 20, [iccp, srgb]), 'image/png');
    if (!('bytes' in out)) throw new Error(out.refused);
    expect(Buffer.from(out.bytes)).toEqual(png(20, 20, [srgb]));
  });

  it('refuses bytes that do not match the content type', () => {
    expect(inspectPhoto(jpeg(32, 32), 'image/png')).toEqual({ refused: 'unsupported-image' });
    expect(inspectPhoto(png(32, 32), 'image/jpeg')).toEqual({ refused: 'unsupported-image' });
    expect(inspectPhoto(Buffer.from('GIF89a....'), 'image/gif')).toEqual({
      refused: 'unsupported-image',
    });
  });

  it('accepts content type parameters and any letter case', () => {
    expect(inspectPhoto(png(32, 32), 'Image/PNG; charset=binary')).toMatchObject({ format: 'png' });
  });

  it('refuses truncated or broken files', () => {
    const whole = png(32, 32);
    expect(inspectPhoto(whole.subarray(0, 30), 'image/png')).toEqual({
      refused: 'unsupported-image',
    });
    const noEnd = Buffer.from(jpeg(32, 32)).subarray(0, 40);
    expect(inspectPhoto(noEnd, 'image/jpeg')).toEqual({ refused: 'unsupported-image' });
    const badCrc = Buffer.from(whole);
    badCrc[29] = (badCrc[29] ?? 0) ^ 0xff;
    expect(inspectPhoto(badCrc, 'image/png')).toEqual({ refused: 'unsupported-image' });
  });

  it('refuses images that are too small or too large', () => {
    expect(inspectPhoto(png(PHOTO_SIDE_PX.min - 1, 40), 'image/png')).toEqual({
      refused: 'image-size',
    });
    expect(inspectPhoto(jpeg(PHOTO_SIDE_PX.max + 1, 40), 'image/jpeg')).toEqual({
      refused: 'image-size',
    });
  });
});
