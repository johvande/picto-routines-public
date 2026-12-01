import { describe, expect, it } from 'vitest';
import { createSpeachesProvider } from './adapters/speaches.js';

// Live check against the dev stack's STT server. Off unless PICTO_STT_LIVE=1, with
// PICTO_STT_BASE_URL on a loopback address and PICTO_STT_MODEL already present on the server
// (nothing here downloads a model). The no-network guard lets exactly that address through
// when the flag is set. It sends one second of silent WAV and checks the answer's shape only.

const baseUrl = process.env['PICTO_STT_BASE_URL'] ?? '';
const model = process.env['PICTO_STT_MODEL'] ?? '';
const enabled = process.env['PICTO_STT_LIVE'] === '1' && baseUrl !== '' && model !== '';

/** One second of 16 kHz mono 16-bit silence. */
function silentWav(): Uint8Array {
  const samples = 16_000;
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + samples * 2, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(16_000, 24);
  buffer.writeUInt32LE(32_000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(samples * 2, 40);
  return new Uint8Array(buffer);
}

if (enabled) {
  describe('speaches adapter (live dev STT server)', () => {
    it('transcribes a WAV file in the account language', async () => {
      const stt = createSpeachesProvider({ baseUrl });
      const result = await stt.transcribe({
        model,
        audio: silentWav(),
        contentType: 'audio/wav',
        language: 'nl',
      });
      expect(typeof result.text).toBe('string');
      expect(result.language).toBe('nl');
      expect(result.durationSeconds).toBeGreaterThan(0);
    }, 120_000);
  });
} else {
  describe.skip('speaches adapter (live): skipped, set PICTO_STT_LIVE=1, PICTO_STT_BASE_URL and PICTO_STT_MODEL', () => {
    it('skipped', () => {});
  });
}
