// Provider-agnostic speech-to-text interface (STT-01, ADR-0020). Callers depend on these types
// only; adapters live in src/adapters/. Audio never leaves the EU: there is no non-EU STT
// provider and no opt-in for one.

export interface SttRequest {
  /** Model ID on the STT server. */
  model: string;
  audio: Uint8Array;
  /** MIME type of `audio`, without parameters (`audio/webm`). */
  contentType: string;
  /** ISO 639 subtag of the account locale (STT-02). Always sent; never auto-detect. */
  language: string;
}

export interface SttResult {
  /** Transcript, trimmed. May be empty when nothing was heard. */
  text: string;
  /** The language that was requested: the account language. */
  language: string;
  /** What the engine reported when it differs from the requested language; a hint only. */
  detectedLanguage: string | null;
  /** Audio length in seconds as the engine measured it, or null when it reports none. */
  durationSeconds: number | null;
  /** Model ID the server reports, or the requested one. */
  model: string;
}

export interface SttProvider {
  readonly id: 'self-hosted';
  readonly region: 'eu';
  transcribe(request: SttRequest, options?: { signal?: AbortSignal }): Promise<SttResult>;
}
