// LLM post-correction of transcripts with the account vocabulary (STT-04, ADR-0023): child
// nicknames and local words ("boterhammen", "zwemles") that the engine mishears. The real
// corrector goes through the LLM router and its harness (S-12, prompt `stt-postcorrect`);
// until then only the interface and the step exist. The step fails open to the engine's
// transcript: the parent sees and corrects the text before parsing either way (STT-03).

export interface AccountVocabulary {
  /** Nicknames of the parent's children. */
  nicknames: readonly string[];
  /** Words the family uses that the engine may not know. */
  localWords: readonly string[];
}

export interface CorrectionInput {
  /** Transcript, NFC. */
  text: string;
  /** ISO 639 subtag of the account language. */
  language: string;
  vocabulary: AccountVocabulary;
}

export interface TranscriptCorrector {
  /** The corrected transcript. Throws on failure; the step then keeps the input. */
  correct(input: CorrectionInput, options?: { signal?: AbortSignal }): Promise<string>;
}

export interface CorrectionResult {
  text: string;
  /** True only when the corrector's text was used and differs from the input. */
  corrected: boolean;
}

/**
 * Output longer than this is treated as the model writing instead of correcting (ADR-0023:
 * post-correction can over-correct), and the input is kept.
 */
const maxCorrectedLength = (inputLength: number) => 2 * inputLength + 100;

export const DEFAULT_CORRECTION_STEP_TIMEOUT_MS = 15_000;

/**
 * Over `timeoutMs` the corrector is aborted and the input is kept, like on any other corrector
 * failure (fails open: ADR-0023 does not say, and the parent checks the text either way).
 */
export async function correctTranscript(
  corrector: TranscriptCorrector | undefined,
  input: CorrectionInput,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<CorrectionResult> {
  const text = input.text.normalize('NFC').trim();
  const { nicknames, localWords } = input.vocabulary;
  const unchanged = { text, corrected: false };
  if (!corrector || text === '' || nicknames.length + localWords.length === 0) return unchanged;

  const timeout = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_CORRECTION_STEP_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  // Also stops waiting for a corrector that ignores the signal.
  const stopped = new Promise<never>((_resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  stopped.catch(() => undefined);

  let output: string;
  try {
    output = await Promise.race([
      Promise.resolve().then(() => corrector.correct({ ...input, text }, { signal })),
      stopped,
    ]);
  } catch {
    return unchanged;
  }
  if (typeof output !== 'string') return unchanged;
  const corrected = output.normalize('NFC').trim();
  if (corrected === '' || corrected.length > maxCorrectedLength(text.length)) return unchanged;
  return { text: corrected, corrected: corrected !== text };
}
