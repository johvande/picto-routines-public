import { describe, expect, it } from 'vitest';
import { checkDependencies, type CheckOutcome, type DependencyChecker } from './dependencies.js';

const fake = (name: string, outcome: CheckOutcome): DependencyChecker => ({
  name,
  check: () => Promise.resolve(outcome),
});

// Each call moves the clock 5 ms, so one check measures 5 ms.
const clock = () => {
  let t = 0;
  return () => (t += 5);
};

describe('checkDependencies', () => {
  it('reports ok with latency when every dependency is up', async () => {
    const report = await checkDependencies(
      [fake('postgres', { status: 'up', detail: { pgvector: '0.8.1' } })],
      { now: clock() },
    );
    expect(report.status).toBe('ok');
    expect(report.dependencies['postgres']).toEqual({
      status: 'up',
      detail: { pgvector: '0.8.1' },
      latencyMs: 5,
    });

    const two = await checkDependencies([
      fake('postgres', { status: 'up' }),
      fake('stt', { status: 'up' }),
    ]);
    expect(two.status).toBe('ok');
    expect(Object.keys(two.dependencies)).toEqual(['postgres', 'stt']);
  });

  it('is degraded when one dependency is down or unconfigured', async () => {
    const down = await checkDependencies([
      fake('postgres', { status: 'up' }),
      fake('s3:private', { status: 'down', reason: 'bucket_missing' }),
    ]);
    expect(down.status).toBe('degraded');
    expect(down.dependencies['s3:private']).toMatchObject({
      status: 'down',
      reason: 'bucket_missing',
    });

    const unconfigured = await checkDependencies([fake('llm', { status: 'unconfigured' })]);
    expect(unconfigured).toEqual({
      status: 'degraded',
      dependencies: { llm: { status: 'unconfigured' } },
    });
  });

  it('turns a thrown error into a fixed reason, without the error message', async () => {
    const report = await checkDependencies([
      { name: 'postgres', check: () => Promise.reject(new Error('password=secret host=db')) },
    ]);
    expect(report.dependencies['postgres']).toMatchObject({
      status: 'down',
      reason: 'unreachable',
    });
    expect(JSON.stringify(report)).not.toContain('secret');
  });

  it('times out a hanging check and aborts its signal', async () => {
    let aborted = false;
    const hanging: DependencyChecker = {
      name: 'embeddings',
      check: (signal) =>
        new Promise(() => {
          signal.addEventListener('abort', () => (aborted = true));
        }),
    };
    const report = await checkDependencies([hanging], { timeoutMs: 10 });
    expect(report.dependencies['embeddings']).toMatchObject({ status: 'down', reason: 'timeout' });
    expect(aborted).toBe(true);
  });

  it('is ok with no dependencies', async () => {
    expect(await checkDependencies([])).toEqual({ status: 'ok', dependencies: {} });
  });
});
