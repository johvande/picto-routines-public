// Checkers for the dependencies in the local stack. The I/O (SQL, S3, HTTP) is
// passed in, so the checks run against fakes in tests (see adapters.ts for the
// real clients).
import type { ModelServerConfig } from '../config.js';
import type { CheckOutcome, DependencyChecker } from './dependencies.js';

export type SqlQuery = (sql: string) => Promise<Record<string, unknown>[]>;

export type HeadBucket = (
  bucket: string,
  signal: AbortSignal,
) => Promise<'ok' | 'missing' | 'forbidden'>;

export type FetchJson = (
  url: string,
  init: { signal: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const unconfigured = (name: string): DependencyChecker => ({
  name,
  check: () => Promise.resolve({ status: 'unconfigured' }),
});

/** PostgreSQL is up and has the pgvector extension (BE-04). */
export function postgresChecker(query: SqlQuery | undefined): DependencyChecker {
  if (!query) return unconfigured('postgres');
  return {
    name: 'postgres',
    async check() {
      const rows = await query("SELECT extversion FROM pg_extension WHERE extname = 'vector'");
      const version = rows[0]?.['extversion'];
      if (typeof version !== 'string') return { status: 'down', reason: 'pgvector_missing' };
      return { status: 'up', detail: { pgvector: version } };
    },
  };
}

/** One bucket of the object store exists and is reachable (BE-05). */
export function bucketChecker(
  role: 'symbols' | 'private',
  bucket: string | undefined,
  headBucket: HeadBucket | undefined,
): DependencyChecker {
  const name = `s3:${role}`;
  if (!bucket || !headBucket) return unconfigured(name);
  return {
    name,
    async check(signal) {
      const result = await headBucket(bucket, signal);
      if (result === 'ok') return { status: 'up', detail: { bucket } };
      return { status: 'down', reason: `bucket_${result}` };
    },
  };
}

/**
 * A model server with an OpenAI-compatible API (Ollama, vLLM, Speaches) is up and
 * has the configured model.
 */
export function modelServerChecker(
  name: 'llm' | 'embeddings' | 'stt',
  server: ModelServerConfig | undefined,
  fetchJson: FetchJson,
): DependencyChecker {
  if (!server) return unconfigured(name);
  return {
    name,
    async check(signal) {
      const res = await fetchJson(`${server.baseUrl.replace(/\/+$/, '')}/v1/models`, { signal });
      if (!res.ok) return { status: 'down', reason: `http_${res.status}` };
      const ids = modelIds(await res.json());
      if (ids === undefined) return { status: 'down', reason: 'unexpected_response' };
      return modelOutcome(server.model, ids);
    },
  };
}

function modelOutcome(model: string | undefined, ids: string[]): CheckOutcome {
  if (model === undefined) return { status: 'up', detail: { model: 'not set' } };
  // Ollama lists untagged models with their implicit `:latest` tag.
  const present = ids.includes(model) || ids.includes(`${model}:latest`);
  return present
    ? { status: 'up', detail: { model } }
    : { status: 'down', reason: 'model_missing' };
}

// Boundary check on the server's response: { data: [{ id: string }, ...] }.
function modelIds(body: unknown): string[] | undefined {
  if (typeof body !== 'object' || body === null || !('data' in body)) return undefined;
  const data = (body as { data: unknown }).data;
  // Ollama sends data: null instead of [] when no model is pulled.
  if (data === null) return [];
  if (!Array.isArray(data)) return undefined;
  const ids: string[] = [];
  for (const entry of data) {
    const id: unknown =
      typeof entry === 'object' && entry !== null ? (entry as { id?: unknown }).id : undefined;
    if (typeof id !== 'string') return undefined;
    ids.push(id);
  }
  return ids;
}
