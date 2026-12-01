import dns from 'node:dns';
import { isIP } from 'node:net';
import { SttConfigError, SttProviderError } from '../errors.js';
import type { SttProvider, SttRequest, SttResult } from '../types.js';
import {
  isLocalAddress,
  isLocalHostName,
  unbracket,
  type HostResolver,
  type ResolvedAddress,
} from './address.js';

// Self-hosted Whisper-class STT (STT-01) over the OpenAI-compatible transcription API of the
// dev stack's speaches service (infra/compose/dev.yml, port 58000). The account language is
// always sent (STT-02), so the engine never auto-detects; a different language in its answer
// is passed on as a hint only. Temperature 0 for repeatable transcripts.

export const DEFAULT_STT_TIMEOUT_MS = 60_000;
/** Largest time limit the timers accept (2^31 - 1 ms). */
const MAX_TIMEOUT_MS = 2_147_483_647;

export interface SpeachesOptions {
  /** Server root, without `/v1` (PICTO_STT_BASE_URL). */
  baseUrl: string;
  timeoutMs?: number;
  /**
   * Exact hosts written on the self-hosted row of the processor register. Any other host must
   * be local (loopback, private address, `localhost` or a single-label service name).
   */
  euHosts?: readonly string[];
  /** Injected in tests. Defaults to the global fetch, looked up at call time. */
  fetch?: typeof fetch;
  /** Injected in tests. Defaults to the system resolver, looked up at call time. */
  resolve?: HostResolver;
}

/** Looked up through the module object at call time, so the test guard can block it. */
const systemResolver: HostResolver = (hostname) =>
  dns.promises.lookup(hostname, { all: true, family: 0, order: 'verbatim' });

/** The multipart filename: some servers pick the decoder by its extension. */
const FILE_EXTENSIONS: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
};

interface VerboseTranscription {
  text?: unknown;
  language?: unknown;
  duration?: unknown;
  model?: unknown;
}

export function createSpeachesProvider(options: SpeachesOptions): SttProvider {
  const url = URL.parse(options.baseUrl);
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
    throw new SttConfigError('baseUrl must be an http or https URL');
  }
  const listed = (options.euHosts ?? []).includes(url.host);
  if (!listed && !isLocalHostName(url.hostname)) {
    throw new SttConfigError('baseUrl host is neither local nor on the self-hosted register row');
  }
  const host = unbracket(url.hostname);
  const resolveHost = options.resolve ?? systemResolver;
  const timeoutMs = options.timeoutMs ?? DEFAULT_STT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new SttConfigError('timeoutMs must be a whole number of milliseconds above 0');
  }
  const endpoint = `${options.baseUrl.replace(/\/+$/, '')}/v1/audio/transcriptions`;

  /**
   * Before every call, same rule as hostAllowed of the self-hosted LLM adapter: a name is
   * resolved, fail closed on any resolver error or empty answer. A host that is allowed
   * because it is local (not listed) must resolve to loopback or private addresses only. A
   * literal IP was checked at creation. Not pinned: fetch does its own lookup afterwards, so a
   * rebinding window remains between this check and the connect (open question S27-9).
   */
  async function hostAllowed(): Promise<boolean> {
    if (isIP(host)) return true;
    let addresses: ResolvedAddress[];
    try {
      addresses = await Promise.resolve().then(() => resolveHost(host));
    } catch {
      return false;
    }
    if (addresses.length === 0) return false;
    if (!listed) return addresses.every((a) => isLocalAddress(a.address));
    return true;
  }

  async function transcribe(
    request: SttRequest,
    callOptions: { signal?: AbortSignal } = {},
  ): Promise<SttResult> {
    // The time limit also covers the name lookup.
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = callOptions.signal ? AbortSignal.any([timeout, callOptions.signal]) : timeout;
    if (!(await hostAllowed())) throw new SttProviderError('refused');
    // Stopped during the lookup: send nothing.
    if (signal.aborted) {
      throw new SttProviderError(timeout.aborted ? 'timeout' : 'unavailable', {
        cause: signal.reason,
      });
    }
    const form = new FormData();
    // Copied into a plain ArrayBuffer, which Blob needs (the input may sit on a shared one).
    const bytes = new Uint8Array(request.audio);
    const extension = FILE_EXTENSIONS[request.contentType];
    form.set(
      'file',
      new Blob([bytes], { type: request.contentType }),
      extension ? `audio.${extension}` : 'audio',
    );
    form.set('model', request.model);
    form.set('language', request.language);
    form.set('response_format', 'verbose_json');
    form.set('temperature', '0');

    const doFetch = options.fetch ?? globalThis.fetch;

    let response: Response;
    try {
      // A proxy in between must not forward the audio to another host.
      response = await doFetch(endpoint, { method: 'POST', body: form, redirect: 'error', signal });
    } catch (cause) {
      throw new SttProviderError(timeout.aborted ? 'timeout' : 'unavailable', { cause });
    }
    if (!response.ok) {
      // The body may echo the request, so it is discarded unread.
      await response.body?.cancel().catch(() => undefined);
      throw new SttProviderError('http-error', { status: response.status });
    }

    let body: VerboseTranscription;
    try {
      body = (await response.json()) as VerboseTranscription;
    } catch {
      throw new SttProviderError(timeout.aborted ? 'timeout' : 'bad-response');
    }
    if (typeof body !== 'object' || body === null || typeof body.text !== 'string') {
      throw new SttProviderError('bad-response');
    }
    const reported = typeof body.language === 'string' ? body.language.trim() : '';
    const duration = body.duration;
    return {
      text: body.text.trim(),
      language: request.language,
      detectedLanguage: reported !== '' && reported !== request.language ? reported : null,
      durationSeconds:
        typeof duration === 'number' && Number.isFinite(duration) && duration >= 0
          ? duration
          : null,
      model: typeof body.model === 'string' && body.model ? body.model : request.model,
    };
  }

  return { id: 'self-hosted', region: 'eu', transcribe };
}
