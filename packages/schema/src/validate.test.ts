import { describe, expect, it } from 'vitest';
import example from '../examples/nl-BE-ochtend.routine.json' with { type: 'json' };
import { checkFixtures } from './fixtures.js';
import { createSchemaValidator, validateRoutine } from './validate.js';

describe('fixtures', async () => {
  const results = await checkFixtures();

  it('finds the starter-pack examples and invalid fixtures', () => {
    expect(results.filter((r) => r.group === 'examples').length).toBeGreaterThanOrEqual(6);
    expect(results.filter((r) => r.group === 'invalid').length).toBeGreaterThanOrEqual(12);
  });

  it.each(results.map((r) => [`${r.group}/${r.file}`, r] as const))('%s', (_name, r) => {
    expect(r.passed).toBe(true);
  });

  it('includes the Greek and Bulgarian smoke tests', () => {
    const files = results.map((r) => r.file);
    expect(files).toContain('el-GR-smoke-test.routine.json');
    expect(files).toContain('bg-BG-smoke-test.routine.json');
  });
});

describe('validateRoutine', () => {
  it('returns the typed document when valid', () => {
    const result = validateRoutine(example);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.steps[0].conceptId).toMatch(/\./);
  });

  it('reports path and rule without echoing the value', () => {
    const secret = 'Lukas heeft een diagnose';
    const result = validateRoutine({ ...example, title: secret, layout: { template: 'poster' } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((i) => i.path)).toContain('/layout');
    expect(JSON.stringify(result.issues)).not.toContain(secret);
  });

  // S23b-0 option (c), schema 1.1.0: whether the step's concept is the model's concept hint.
  it('accepts steps[].conceptFromHint as a boolean and nothing else', () => {
    const [first, ...rest] = example.steps;
    const withFlag = (value: unknown) => ({
      ...example,
      steps: [{ ...first, conceptFromHint: value }, ...rest],
    });
    expect(validateRoutine(withFlag(true)).ok).toBe(true);
    expect(validateRoutine(withFlag(false)).ok).toBe(true);
    const wrong = validateRoutine(withFlag('yes'));
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.issues.map((i) => i.path)).toContain('/steps/0/conceptFromHint');
  });

  it('rejects non-objects', () => {
    expect(validateRoutine(null).ok).toBe(false);
    expect(validateRoutine('routine').ok).toBe(false);
  });
});

describe('createSchemaValidator', () => {
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['label'],
    properties: { label: { type: 'string', minLength: 1 } },
  };

  it('accepts data that matches a caller-supplied schema', () => {
    const validate = createSchemaValidator<{ label: string }>(schema);
    expect(validate({ label: 'Opstaan' })).toEqual({ ok: true, value: { label: 'Opstaan' } });
  });

  it('reports paths and rules, never the rejected value', () => {
    const validate = createSchemaValidator(schema);
    const result = validate({ label: '', extra: 'SENTINEL-VALUE' });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('SENTINEL-VALUE');
    if (!result.ok) {
      expect(result.issues.map((i) => i.keyword).sort()).toEqual([
        'additionalProperties',
        'minLength',
      ]);
    }
  });

  it('compiles two schemas with the same $id without a collision', () => {
    const a = createSchemaValidator({ ...schema, $id: 'urn:test:same' });
    const b = createSchemaValidator({ ...schema, $id: 'urn:test:same' });
    expect(a({ label: 'x' }).ok && b({ label: 'x' }).ok).toBe(true);
  });
});
