import { describe, expect, it } from 'vitest';
import {
  correctTranscript,
  type AccountVocabulary,
  type TranscriptCorrector,
} from './correction.js';
import { createFakeCorrector } from './testing/fake-corrector.js';

const vocabulary: AccountVocabulary = { nicknames: ['Lukas'], localWords: ['boterhammen'] };
const input = { text: 'lucas eet boter hammen', language: 'nl', vocabulary };

describe('correctTranscript (STT-04)', () => {
  it('returns the corrector output with the account vocabulary passed in', async () => {
    const corrector = createFakeCorrector(() => 'Lukas eet boterhammen');
    expect(await correctTranscript(corrector, input)).toEqual({
      text: 'Lukas eet boterhammen',
      corrected: true,
    });
    expect(corrector.calls).toEqual([input]);
  });

  it('does not call the corrector when the account has no vocabulary', async () => {
    const corrector = createFakeCorrector(() => 'changed');
    const empty = { nicknames: [], localWords: [] };
    expect(await correctTranscript(corrector, { ...input, vocabulary: empty })).toEqual({
      text: 'lucas eet boter hammen',
      corrected: false,
    });
    expect(corrector.calls).toHaveLength(0);
  });

  it('does not call the corrector for an empty transcript', async () => {
    const corrector = createFakeCorrector(() => 'Lukas');
    expect(await correctTranscript(corrector, { ...input, text: '  ' })).toEqual({
      text: '',
      corrected: false,
    });
    expect(corrector.calls).toHaveLength(0);
  });

  it('keeps the transcript when there is no corrector yet', async () => {
    expect(await correctTranscript(undefined, input)).toEqual({
      text: 'lucas eet boter hammen',
      corrected: false,
    });
  });

  it('keeps the transcript when the corrector fails', async () => {
    const corrector = createFakeCorrector(() => {
      throw new Error('model down');
    });
    expect(await correctTranscript(corrector, input)).toEqual({
      text: 'lucas eet boter hammen',
      corrected: false,
    });
  });

  it('keeps the transcript when the corrector returns nothing or far too much (over-correction)', async () => {
    for (const output of ['', '   ', 'x'.repeat(2 * input.text.length + 101)]) {
      const corrector = createFakeCorrector(() => output);
      expect(await correctTranscript(corrector, input)).toEqual({
        text: 'lucas eet boter hammen',
        corrected: false,
      });
    }
  });

  it('reports no correction when the output is the same text', async () => {
    const corrector = createFakeCorrector((i) => ` ${i.text} `);
    expect(await correctTranscript(corrector, input)).toEqual({
      text: 'lucas eet boter hammen',
      corrected: false,
    });
  });

  it('aborts a corrector over the time limit and keeps the transcript (fails open)', async () => {
    let aborted = false;
    const corrector: TranscriptCorrector = {
      correct: (_i, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            aborted = true;
            reject(options.signal?.reason);
          });
        }),
    };
    expect(await correctTranscript(corrector, input, { timeoutMs: 20 })).toEqual({
      text: 'lucas eet boter hammen',
      corrected: false,
    });
    expect(aborted).toBe(true);
  });

  it('stops waiting for a corrector that ignores the abort', async () => {
    const corrector: TranscriptCorrector = { correct: () => new Promise(() => undefined) };
    const started = performance.now();
    expect(await correctTranscript(corrector, input, { timeoutMs: 20 })).toEqual({
      text: 'lucas eet boter hammen',
      corrected: false,
    });
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it('keeps the transcript when the caller goes away during correction', async () => {
    const corrector: TranscriptCorrector = { correct: () => new Promise(() => undefined) };
    const controller = new AbortController();
    const pending = correctTranscript(corrector, input, { signal: controller.signal });
    controller.abort();
    expect(await pending).toEqual({ text: 'lucas eet boter hammen', corrected: false });
  });

  it('normalises input and output to NFC', async () => {
    const decomposed = 'café';
    const corrector = createFakeCorrector((i) => `${i.text} Lukas`.normalize('NFD'));
    const result = await correctTranscript(corrector, { ...input, text: decomposed });
    expect(corrector.calls[0]?.text).toBe('café');
    expect(result).toEqual({ text: 'café Lukas', corrected: true });
  });
});
