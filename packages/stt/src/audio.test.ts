import { describe, expect, it } from 'vitest';
import { AUDIO_LIMITS, audioContentType, matchesAudioSignature } from './audio.js';

const bytes = (...b: number[]) => new Uint8Array([...b, 0, 0, 0, 0, 0, 0, 0, 0]);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

describe('audio limits (fail closed)', () => {
  it('has the chosen limits (open question S27-3)', () => {
    expect(AUDIO_LIMITS).toEqual({ maxBytes: 8 * 1024 * 1024, maxDurationSeconds: 120 });
  });
});

describe('audioContentType', () => {
  it('accepts the recorder formats of current browsers, with parameters', () => {
    expect(audioContentType('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(audioContentType('audio/ogg')).toBe('audio/ogg');
    expect(audioContentType('audio/mp4')).toBe('audio/mp4');
    expect(audioContentType('audio/mpeg')).toBe('audio/mpeg');
    expect(audioContentType('Audio/WAV')).toBe('audio/wav');
  });

  it('maps the WAV aliases to audio/wav', () => {
    expect(audioContentType('audio/x-wav')).toBe('audio/wav');
    expect(audioContentType('audio/wave')).toBe('audio/wav');
  });

  it('refuses anything else', () => {
    for (const type of [undefined, '', 'audio/flac', 'video/webm', 'text/plain', 'audio/*']) {
      expect(audioContentType(type)).toBeUndefined();
    }
  });
});

describe('matchesAudioSignature', () => {
  it('accepts bytes that start like the claimed container', () => {
    expect(matchesAudioSignature('audio/webm', bytes(0x1a, 0x45, 0xdf, 0xa3))).toBe(true);
    expect(matchesAudioSignature('audio/ogg', bytes(...ascii('OggS')))).toBe(true);
    expect(matchesAudioSignature('audio/mp4', bytes(0, 0, 0, 0x20, ...ascii('ftyp')))).toBe(true);
    expect(matchesAudioSignature('audio/mpeg', bytes(...ascii('ID3')))).toBe(true);
    expect(matchesAudioSignature('audio/mpeg', bytes(0xff, 0xfb))).toBe(true);
    expect(
      matchesAudioSignature('audio/wav', bytes(...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WAVE'))),
    ).toBe(true);
  });

  it('refuses bytes of another format or too short to tell', () => {
    expect(matchesAudioSignature('audio/webm', bytes(...ascii('OggS')))).toBe(false);
    expect(
      matchesAudioSignature('audio/wav', bytes(...ascii('RIFF'), 1, 2, 3, 4, ...ascii('AVI '))),
    ).toBe(false);
    expect(matchesAudioSignature('audio/mpeg', bytes(0xff, 0x00))).toBe(false);
    expect(matchesAudioSignature('audio/ogg', new Uint8Array(ascii('Og')))).toBe(false);
    expect(matchesAudioSignature('audio/webm', new TextEncoder().encode('{"text":"hi"}'))).toBe(
      false,
    );
  });
});
