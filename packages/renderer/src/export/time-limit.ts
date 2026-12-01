// Time limit for a render on request (S-25 export, S-24 preview). It covers only the
// asynchronous parts (reading assets, rasterising): the synchronous Typst compile blocks the
// process and the timer cannot fire while it runs (open question S25-1).

export class RenderTimeoutError extends Error {
  override name = 'RenderTimeoutError';
  readonly code = 'render-timeout';
  constructor() {
    super('render-timeout');
  }
}

/** The work's answer, or RenderTimeoutError after `timeoutMs`. A late failure is dropped. */
export async function withTimeLimit<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new RenderTimeoutError()), timeoutMs);
  });
  // Work that fails after the time limit answered is dropped, never reported.
  work.catch(() => undefined);
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
