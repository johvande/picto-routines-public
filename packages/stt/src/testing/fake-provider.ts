import { SttProviderError, type SttProviderErrorCode } from '../errors.js';
import type { SttProvider, SttRequest, SttResult } from '../types.js';

/** What the fake does on a call: answer with a result (partial, filled in) or fail. */
export type FakeSttStep =
  { result: Partial<SttResult> } | { error: SttProviderErrorCode } | { hang: true };

export interface FakeSttProvider extends SttProvider {
  calls: SttRequest[];
}

/**
 * An in-process STT provider. `hang` waits until the caller's signal aborts, then fails with
 * `timeout`, like the adapter's own time limit.
 */
export function createFakeSttProvider(
  step: FakeSttStep | ((request: SttRequest) => FakeSttStep),
): FakeSttProvider {
  const calls: SttRequest[] = [];
  return {
    id: 'self-hosted',
    region: 'eu',
    calls,
    async transcribe(request, options = {}) {
      calls.push(request);
      const s = typeof step === 'function' ? step(request) : step;
      if ('error' in s) throw new SttProviderError(s.error);
      if ('hang' in s) {
        await new Promise<void>((resolve) => {
          if (options.signal?.aborted) resolve();
          options.signal?.addEventListener('abort', () => resolve());
        });
        throw new SttProviderError('timeout');
      }
      return {
        text: 'opstaan, plassen, aankleden',
        language: request.language,
        detectedLanguage: null,
        durationSeconds: 3,
        model: request.model,
        ...s.result,
      };
    },
  };
}
