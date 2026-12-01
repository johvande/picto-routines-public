// Client for GET /v1/credits (apps/api symbols module). The response is checked here, at
// the boundary, before the page renders it.

export interface Credit {
  setId: string;
  setVersion: string;
  name: string;
  licence: string;
  attribution: string;
  /** Only http and https URLs survive, since the page renders it as a link. */
  sourceUrl?: string;
}

export const CREDITS_URL = '/v1/credits';

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function safeUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:' ? value : undefined;
  } catch {
    return undefined;
  }
}

function parseCredit(raw: unknown): Credit {
  const fields = ['setId', 'setVersion', 'name', 'licence', 'attribution'] as const;
  if (!isObject(raw) || fields.some((f) => typeof raw[f] !== 'string')) {
    throw new Error('credits: malformed response');
  }
  const r = raw as Record<(typeof fields)[number], string> & { sourceUrl?: unknown };
  return {
    setId: r.setId,
    setVersion: r.setVersion,
    name: r.name,
    licence: r.licence,
    attribution: r.attribution,
    sourceUrl: safeUrl(r.sourceUrl),
  };
}

export async function fetchCredits(fetchImpl: typeof fetch = fetch): Promise<Credit[]> {
  const res = await fetchImpl(CREDITS_URL, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`credits: HTTP ${res.status}`);
  const body: unknown = await res.json();
  if (!isObject(body) || !Array.isArray(body['sets'])) {
    throw new Error('credits: malformed response');
  }
  return body['sets'].map(parseCredit);
}
