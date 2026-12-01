// Dependency health (S-03). Each external dependency has a checker; the report
// carries fixed reason codes only, never error messages, URLs or credentials.

export type CheckOutcome =
  | { status: 'up'; detail?: Record<string, string> }
  | { status: 'down'; reason: string }
  | { status: 'unconfigured' };

export interface DependencyChecker {
  name: string;
  check(signal: AbortSignal): Promise<CheckOutcome>;
}

export type DependencyReport = CheckOutcome & { latencyMs?: number };

export interface HealthReport {
  status: 'ok' | 'degraded';
  dependencies: Record<string, DependencyReport>;
}

export const DEFAULT_TIMEOUT_MS = 2000;

export async function checkDependencies(
  checkers: readonly DependencyChecker[],
  options: { timeoutMs?: number; now?: () => number } = {},
): Promise<HealthReport> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const now = options.now ?? (() => performance.now());

  const entries = await Promise.all(
    checkers.map(async (checker): Promise<[string, DependencyReport]> => {
      const started = now();
      const outcome = await runWithTimeout(checker, timeoutMs);
      if (outcome.status === 'unconfigured') return [checker.name, outcome];
      return [checker.name, { ...outcome, latencyMs: Math.round(now() - started) }];
    }),
  );

  const dependencies = Object.fromEntries(entries);
  const allUp = entries.every(([, report]) => report.status === 'up');
  return { status: allUp ? 'ok' : 'degraded', dependencies };
}

async function runWithTimeout(
  checker: DependencyChecker,
  timeoutMs: number,
): Promise<CheckOutcome> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<CheckOutcome>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ status: 'down', reason: 'timeout' });
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      checker
        .check(controller.signal)
        .catch((): CheckOutcome => ({ status: 'down', reason: 'unreachable' })),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}
