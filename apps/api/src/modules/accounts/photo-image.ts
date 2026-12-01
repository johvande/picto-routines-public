// Checks on an uploaded parent photo (S-26, PIC-09) before it is stored: the bytes must be the
// PNG or JPEG the Content-Type names, the size must fit a card, and metadata is dropped. The web
// app crops and re-encodes on a canvas, which already leaves out Exif (GPS position, camera,
// time); this is the server's own check for a request made another way. Only the structure is
// read; pixels are not decoded (no image library, S26-2). Pure: no I/O, no logging.
import { crc32 } from 'node:zlib';

export type PhotoFormat = 'png' | 'jpg';

/** Pixels per side: big enough to print, small enough for a card (the web app sends 1024). */
export const PHOTO_SIDE_PX = { min: 16, max: 4096 } as const;

export interface CheckedPhoto {
  format: PhotoFormat;
  contentType: 'image/png' | 'image/jpeg';
  width: number;
  height: number;
  /** The file without its metadata. */
  bytes: Uint8Array;
}

export type PhotoRefusal = { refused: 'unsupported-image' | 'image-size' };

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/**
 * Chunks that make up the picture; text, time, Exif, ICC profile (iCCP, as JPEG APP2) and
 * private chunks are dropped.
 */
const PNG_KEPT = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'sRGB', 'gAMA', 'cHRM', 'pHYs']);

class Broken extends Error {}

function inspectPng(input: Buffer): { width: number; height: number; bytes: Buffer } {
  if (input.length < 8 || !input.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Broken();
  const kept: Buffer[] = [PNG_SIGNATURE];
  let at = 8;
  let size: { width: number; height: number } | undefined;
  let ended = false;
  while (!ended) {
    if (at + 12 > input.length) throw new Broken();
    const length = input.readUInt32BE(at);
    const end = at + 12 + length;
    if (length > 0x7fffffff || end > input.length) throw new Broken();
    const type = input.toString('latin1', at + 4, at + 8);
    // A chunk type is four ASCII letters (PNG spec): a binary field, not user text.
    if (!/^[A-Za-z]{4}$/.test(type)) throw new Broken();
    const crc = input.readUInt32BE(end - 4);
    if (crc32(input.subarray(at + 4, end - 4)) !== crc) throw new Broken();
    if (at === 8) {
      if (type !== 'IHDR' || length !== 13) throw new Broken();
      size = { width: input.readUInt32BE(at + 8), height: input.readUInt32BE(at + 12) };
    }
    if (PNG_KEPT.has(type)) kept.push(input.subarray(at, end));
    ended = type === 'IEND';
    at = end;
  }
  if (!size) throw new Broken();
  return { ...size, bytes: Buffer.concat(kept) };
}

// JPEG markers: SOF0 to SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
const isSof = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
/** APP14 (Adobe colour transform) changes how the picture decodes; kept. */
const isDroppedMeta = (m: number) => (m >= 0xe1 && m <= 0xed) || m === 0xef || m === 0xfe;
/** A plain JFIF APP0: 'JFIF\0', version, units, density and a 0 by 0 thumbnail, nothing else. */
const PLAIN_JFIF_LENGTH = 16;
const isPlainJfif = (segment: Buffer) =>
  segment.length === 2 + PLAIN_JFIF_LENGTH &&
  segment.toString('latin1', 4, 9) === 'JFIF\0' &&
  segment[16] === 0 &&
  segment[17] === 0;
/**
 * Any other APP0 is dropped: a JFXX extension or a JFIF thumbnail can hold a small copy of the
 * uncropped picture, and decoders do not need APP0.
 */
const isKept = (marker: number, segment: Buffer) =>
  marker === 0xe0 ? isPlainJfif(segment) : !isDroppedMeta(marker);

/**
 * The end of the entropy-coded data that starts at `from`: the first marker that is not a
 * stuffed byte (FF00) or a restart marker (RST0 to RST7). No marker before the end: broken.
 */
function scanEnd(input: Buffer, from: number): number {
  let at = from;
  for (;;) {
    if (at + 1 >= input.length) throw new Broken();
    if (input[at] !== 0xff) {
      at += 1;
      continue;
    }
    const next = input[at + 1] ?? 0;
    if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) at += 2;
    else if (next === 0xff)
      at += 1; // fill byte before a marker
    else return at;
  }
}

function inspectJpeg(input: Buffer): { width: number; height: number; bytes: Buffer } {
  if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) throw new Broken();
  const kept: Buffer[] = [input.subarray(0, 2)];
  let at = 2;
  let size: { width: number; height: number } | undefined;
  let scanned = false;
  for (;;) {
    if (at + 2 > input.length || input[at] !== 0xff) throw new Broken();
    const marker = input[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    if (marker === 0xd9) {
      // End of image after at least one scan; anything after it is dropped.
      if (!size || !scanned) throw new Broken();
      kept.push(input.subarray(at, at + 2));
      return { ...size, bytes: Buffer.concat(kept) };
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      throw new Broken(); // only inside scan data, or not at all
    }
    if (at + 4 > input.length) throw new Broken();
    const length = input.readUInt16BE(at + 2);
    const end = at + 2 + length;
    if (length < 2 || end > input.length) throw new Broken();
    if (isSof(marker)) {
      if (length < 8) throw new Broken();
      size = { height: input.readUInt16BE(at + 5), width: input.readUInt16BE(at + 7) };
    }
    if (marker === 0xda) {
      // Start of scan: the header and its entropy-coded data are kept as they are.
      if (!size) throw new Broken();
      const dataEnd = scanEnd(input, end);
      kept.push(input.subarray(at, dataEnd));
      scanned = true;
      at = dataEnd;
      continue;
    }
    const segment = input.subarray(at, end);
    if (isKept(marker, segment)) kept.push(segment);
    at = end;
  }
}

/** The media type without parameters, in lower case. */
const mediaType = (contentType: string) => contentType.split(';')[0]?.trim().toLowerCase() ?? '';

/**
 * The photo without metadata and its size, or why it is refused: `unsupported-image` for
 * anything but a well-formed PNG or JPEG matching its Content-Type, `image-size` for a side
 * outside PHOTO_SIDE_PX.
 */
export function inspectPhoto(bytes: Uint8Array, contentType: string): CheckedPhoto | PhotoRefusal {
  const input = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = mediaType(contentType);
  let out: { width: number; height: number; bytes: Buffer };
  let format: PhotoFormat;
  try {
    if (type === 'image/png') {
      out = inspectPng(input);
      format = 'png';
    } else if (type === 'image/jpeg') {
      out = inspectJpeg(input);
      format = 'jpg';
    } else {
      return { refused: 'unsupported-image' };
    }
  } catch (error) {
    if (error instanceof Broken || error instanceof RangeError) {
      return { refused: 'unsupported-image' };
    }
    throw error;
  }
  const fits = (n: number) => n >= PHOTO_SIDE_PX.min && n <= PHOTO_SIDE_PX.max;
  if (!fits(out.width) || !fits(out.height)) return { refused: 'image-size' };
  return {
    format,
    contentType: format === 'png' ? 'image/png' : 'image/jpeg',
    width: out.width,
    height: out.height,
    bytes: new Uint8Array(out.bytes),
  };
}
