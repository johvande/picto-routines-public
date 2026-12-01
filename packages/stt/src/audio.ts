// Upload limits for voice input, all fail closed (STT-03). The numbers are Claude's call and
// open for Johan (docs/open-questions.md S27-3). Duration is checked on what the engine
// measured: reading it from the container before transcription needs a parser per format.

export const AUDIO_LIMITS = {
  /** About 4 minutes of 16 kHz mono WAV, far more of Opus or AAC. */
  maxBytes: 8 * 1024 * 1024,
  /** A spoken routine of a dozen steps takes well under a minute. */
  maxDurationSeconds: 120,
} as const;

/** Formats of MediaRecorder (Chrome, Firefox: webm or ogg; Safari: mp4) plus files. */
export const AUDIO_CONTENT_TYPES = [
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
] as const;
export type AudioContentType = (typeof AUDIO_CONTENT_TYPES)[number];

const ALIASES: Record<string, AudioContentType> = {
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
};

/** The allowed type of a Content-Type header (parameters dropped), or undefined. */
export function audioContentType(header: string | undefined): AudioContentType | undefined {
  const type = (header ?? '').split(';', 1)[0]?.trim().toLowerCase() ?? '';
  if ((AUDIO_CONTENT_TYPES as readonly string[]).includes(type)) return type as AudioContentType;
  return ALIASES[type];
}

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0) =>
  bytes.length >= offset + signature.length && signature.every((b, i) => bytes[offset + i] === b);

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const EBML = [0x1a, 0x45, 0xdf, 0xa3];
const OGG = ascii('OggS');
const FTYP = ascii('ftyp');
const ID3 = ascii('ID3');
const RIFF = ascii('RIFF');
const WAVE = ascii('WAVE');

/** True when the bytes start like the claimed container, so no other data is sent as audio. */
export function matchesAudioSignature(type: AudioContentType, bytes: Uint8Array): boolean {
  switch (type) {
    case 'audio/webm':
      return startsWith(bytes, EBML);
    case 'audio/ogg':
      return startsWith(bytes, OGG);
    case 'audio/mp4':
      return startsWith(bytes, FTYP, 4);
    case 'audio/mpeg': {
      // An ID3 tag, or an MPEG audio frame sync (11 set bits).
      const first = bytes[0] ?? 0;
      const second = bytes[1] ?? 0;
      return startsWith(bytes, ID3) || (first === 0xff && (second & 0xe0) === 0xe0);
    }
    case 'audio/wav':
      return startsWith(bytes, RIFF) && startsWith(bytes, WAVE, 8);
  }
}
