// Privacy lint (DM-04, S-20): no diagnosis-like column or field names in SQL migrations,
// JSON Schemas or TypeScript type definitions. This test runs in the CI test step.
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PRIVACY_LINT_ALLOWLIST,
  lintJsonSchema,
  lintRepo,
  lintSql,
  lintTypeScript,
} from './privacy-lint';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const names = (findings: { name: string }[]) => findings.map((f) => f.name);

describe('lintSql', () => {
  it('fails on a diagnosis column', () => {
    const findings = lintSql('CREATE TABLE child (id int, diagnosis text);', 'x/0001_a.sql');
    expect(findings).toEqual([
      { file: 'x/0001_a.sql', line: 1, name: 'diagnosis', term: 'diagnos' },
    ]);
  });

  it.each([
    ['condition'],
    ['disability'],
    ['autism_level'],
    ['has_adhd'],
    ['medical_notes'],
    ['health_info'],
    ['therapy_plan'],
    ['iq'],
    ['iq_score'],
    ['"childIQ"'],
    ['"hasAdhd"'],
    ['childdiagnosis'],
    ['aandoening'],
    ['beperking'],
    ['medische_gegevens'],
    ['gezondheid'],
    ['therapie'],
    ['stoornis'],
    ['autisme'],
  ])('fails on the column %s', (column) => {
    const sql = `CREATE TABLE child (\n  id int,\n  ${column} text\n);`;
    const findings = lintSql(sql, 'm.sql');
    expect(findings).toHaveLength(1);
    expect(findings[0]?.line).toBe(3);
  });

  it('fails on an added column', () => {
    expect(names(lintSql('ALTER TABLE child ADD COLUMN "Diagnose" text;', 'm.sql'))).toEqual([
      'Diagnose',
    ]);
  });

  it('ignores comments and string literals', () => {
    const sql = [
      '-- no diagnosis field here (DM-04)',
      '/* health data never stored */',
      "CREATE TABLE child (nickname text CHECK (nickname <> 'adhd'));",
    ].join('\n');
    expect(lintSql(sql, 'm.sql')).toEqual([]);
  });

  it('is not fooled by comment markers inside string literals', () => {
    const sql = "CREATE TABLE t (sep text DEFAULT '--', diagnosis text, note text DEFAULT '/*');";
    expect(names(lintSql(sql, 'm.sql'))).toEqual(['diagnosis']);
  });

  it('skips dollar-quoted and escape string literals', () => {
    const sql = "SELECT $$ diagnosis $$, $x$ adhd $x$, E'it''s \\' health';";
    expect(lintSql(sql, 'm.sql')).toEqual([]);
  });

  it.each([['disabled'], ['additional'], ['liquid'], ['equipment'], ['conditional_label']])(
    'passes on the ordinary name %s',
    (column) => {
      expect(lintSql(`CREATE TABLE t (${column} text);`, 'm.sql')).toEqual([]);
    },
  );
});

describe('lintJsonSchema', () => {
  it('fails on a property name and reports its line', () => {
    // Fixtures are JSON text, so the repository scan does not flag this test file.
    const schema = [
      '{',
      '  "type": "object",',
      '  "properties": {',
      '    "nickname": {',
      '      "type": "string"',
      '    },',
      '    "healthNotes": {}',
      '  }',
      '}',
    ].join('\n');
    expect(lintJsonSchema(schema, 's.schema.json')).toEqual([
      { file: 's.schema.json', line: 7, name: 'healthNotes', term: 'health' },
    ]);
  });

  it('checks nested $defs properties', () => {
    const schema = '{"$defs": {"child": {"properties": {"therapist": {"type": "string"}}}}}';
    expect(names(lintJsonSchema(schema, 's.schema.json'))).toEqual(['therapist']);
  });

  it('does not flag descriptions', () => {
    const schema = JSON.stringify({
      description: 'Never holds a diagnosis (DM-04).',
      properties: { nickname: { description: 'No health details.' } },
    });
    expect(lintJsonSchema(schema, 's.schema.json')).toEqual([]);
  });
});

describe('lintTypeScript', () => {
  it('fails on an interface field', () => {
    const code = 'export interface Child {\n  nickname: string;\n  therapyNotes?: string;\n}\n';
    expect(lintTypeScript(code, 'a.ts')).toEqual([
      { file: 'a.ts', line: 3, name: 'therapyNotes', term: 'therap' },
    ]);
  });

  it('fails on a type literal field and a quoted field', () => {
    const code = "type Child = { nickname: string; 'medicatie': string; diagnosisCode: number };";
    expect(names(lintTypeScript(code, 'a.ts'))).toEqual(['medicatie', 'diagnosisCode']);
  });

  it('fails on a property in a JSON Schema object written in TypeScript', () => {
    const code =
      "export const body = { type: 'object', properties: { nickname: {}, autismLevel: {} } };";
    expect(names(lintTypeScript(code, 'a.ts'))).toEqual(['autismLevel']);
  });

  it('fails on computed string keys and key types of a Record', () => {
    const code = [
      "type A = { ['diagnosis']: string };",
      'type B = { [`healthNotes`]: string };',
      "type C = Record<'autismLevel' | 'nickname', string>;",
    ].join('\n');
    expect(names(lintTypeScript(code, 'a.ts'))).toEqual([
      'diagnosis',
      'healthNotes',
      'autismLevel',
    ]);
  });

  describe('constructor parameter properties', () => {
    it.each([
      ['public', 'class A { constructor(public diagnosis: string) {} }', 'diagnosis'],
      ['private', 'class A { constructor(private healthNotes: string) {} }', 'healthNotes'],
      ['protected', 'class A { constructor(protected therapyPlan: string) {} }', 'therapyPlan'],
      ['readonly', 'class A { constructor(readonly hasAdhd: boolean) {} }', 'hasAdhd'],
      ['override', 'class A extends B { constructor(override iq: number) { super(); } }', 'iq'],
      [
        'private readonly',
        'class A { constructor(private readonly medicatie: string) {} }',
        'medicatie',
      ],
    ])('fails on a %s parameter property', (_label, code, name) => {
      expect(names(lintTypeScript(code, 'a.ts'))).toEqual([name]);
    });

    it('passes on plain constructor parameters and ordinary parameter properties', () => {
      const code = [
        'class A { constructor(diagnosis: string) {} }',
        'class B { constructor(private readonly disabled: boolean, public label: string) {} }',
        'function f(health: number) { return health; }',
      ].join('\n');
      expect(lintTypeScript(code, 'a.ts')).toEqual([]);
    });
  });

  describe('mapped types', () => {
    it.each([
      ['a literal key', "type A = { [K in 'diagnosis']: string };", ['diagnosis']],
      [
        'a union of literal keys',
        "type A = { [K in 'nickname' | 'autismLevel']: string };",
        ['autismLevel'],
      ],
      [
        'a literal as-clause',
        "type A<T> = { [K in keyof T as 'healthNotes']: T[K] };",
        ['healthNotes'],
      ],
      [
        'a union of literals in the as-clause',
        "type A<T> = { [K in keyof T as 'label' | 'therapie']: T[K] };",
        ['therapie'],
      ],
    ])('fails on %s', (_label, code, expected) => {
      expect(names(lintTypeScript(code, 'a.ts'))).toEqual(expected);
    });

    it('passes on generic keys, computed as-clauses and ordinary literal keys', () => {
      const code = [
        'type A<T> = { [K in keyof T]: T[K] };',
        'type B<T> = { [K in keyof T as `get${string & K}`]: () => T[K] };',
        "type C = { [K in 'nickname' | 'disabled']: string };",
        'type D<T> = { [K in keyof T as Exclude<K, "x">]: T[K] };',
      ].join('\n');
      expect(lintTypeScript(code, 'a.ts')).toEqual([]);
    });
  });

  describe('get and set accessors', () => {
    it.each([
      ['a class getter', 'class A { get diagnosis() { return 1; } }', 'diagnosis'],
      ['a class setter', 'class A { set healthNotes(v: string) {} }', 'healthNotes'],
      ['an interface getter', 'interface A { get therapyPlan(): string }', 'therapyPlan'],
      ['a type literal setter', 'type A = { set iq(v: number) };', 'iq'],
      [
        'an object literal getter',
        'const a = { get childDiagnosis() { return 1; } };',
        'childDiagnosis',
      ],
    ])('fails on %s', (_label, code, name) => {
      expect(names(lintTypeScript(code, 'a.ts'))).toEqual([name]);
    });

    it('passes on ordinary accessors', () => {
      const code = [
        'class A { get label() { return 1; } set disabled(v: boolean) {} }',
        'interface B { get nickname(): string }',
      ].join('\n');
      expect(lintTypeScript(code, 'a.ts')).toEqual([]);
    });
  });

  describe('method signatures', () => {
    it.each([
      ['an interface method', 'interface A { diagnosis(): string }', 'diagnosis'],
      ['an optional interface method', 'interface A { healthCheck?(): void }', 'healthCheck'],
      ['a type literal method', 'type A = { recordTherapy(x: string): void };', 'recordTherapy'],
      ['a quoted method name', "interface A { 'aandoening'(): void }", 'aandoening'],
    ])('fails on %s', (_label, code, name) => {
      expect(names(lintTypeScript(code, 'a.ts'))).toEqual([name]);
    });

    it('passes on ordinary method signatures and their parameters', () => {
      const code = [
        'interface A { list(accountId: string): void; disable(): void }',
        'type B = { remove(diagnosis: string): void };',
      ].join('\n');
      expect(lintTypeScript(code, 'a.ts')).toEqual([]);
    });
  });

  describe('enums', () => {
    it('fails on an enum name', () => {
      expect(names(lintTypeScript('enum DiagnosisKind { A, B }', 'a.ts'))).toEqual([
        'DiagnosisKind',
      ]);
    });

    it.each([
      ['an enum member', 'enum Field { Nickname, Diagnosis }', 'Diagnosis'],
      [
        'a quoted enum member',
        "enum Field { Nickname = 'n', 'health-notes' = 'h' }",
        'health-notes',
      ],
      ['a const enum member', 'const enum Field { Autisme = 1 }', 'Autisme'],
    ])('fails on %s', (_label, code, name) => {
      expect(names(lintTypeScript(code, 'a.ts'))).toEqual([name]);
    });

    it('passes on ordinary enums and string values', () => {
      const code = "enum Status { Disabled = 'diagnosis', Enabled = 'health' }";
      expect(lintTypeScript(code, 'a.ts')).toEqual([]);
    });
  });

  it('ignores strings, comments and ordinary object keys', () => {
    const code = [
      '// a diagnosis field must never exist',
      "const words = ['diagnosis', 'adhd'];",
      "const route = { health: '/health' };",
      'export interface A { disabled: boolean; label: string }',
    ].join('\n');
    expect(lintTypeScript(code, 'a.tsx')).toEqual([]);
  });
});

describe('lintRepo', { timeout: 60_000 }, () => {
  it('passes on the current repository', async () => {
    expect(await lintRepo(repoRoot)).toEqual([]);
  });

  it('scans migrations, JSON Schemas and TypeScript of the repository', async () => {
    // Proof the scan reaches real files: the allowlisted names are found when not allowed.
    const all = await lintRepo(repoRoot, { allowlist: [] });
    expect(all.map((f) => f.file).sort()).toEqual([
      'apps/api/src/app.ts',
      'infra/src/compose-policy.ts',
      'packages/renderer/src/typst/engine.ts',
    ]);
  });

  it('walks SQL migrations, JSON Schemas and TypeScript below the scanned folders', async () => {
    const root = await mkdtemp(join(tmpdir(), 'privacy-lint-'));
    const migrations = join(root, 'apps', 'api', 'migrations');
    await mkdir(migrations, { recursive: true });
    await mkdir(join(root, 'packages', 'schema', 'node_modules'), { recursive: true });
    await writeFile(join(migrations, '0001_a.sql'), 'CREATE TABLE c (medical_notes text);');
    await writeFile(
      join(root, 'packages', 'schema', 'child.schema.json'),
      '{"properties": {"stoornis": {}}}',
    );
    await writeFile(join(root, 'packages', 'schema', 'x.ts'), 'interface X { iq: number }');
    // Dependencies are not ours to check.
    await writeFile(
      join(root, 'packages', 'schema', 'node_modules', 'y.ts'),
      'interface Y { health: number }',
    );
    const found = await lintRepo(root, { allowlist: [] });
    expect(found.map((f) => `${f.file} ${f.name}`).sort()).toEqual([
      'apps/api/migrations/0001_a.sql medical_notes',
      'packages/schema/child.schema.json stoornis',
      'packages/schema/x.ts iq',
    ]);
  });

  it('keeps the allowlist small and explained', () => {
    expect(PRIVACY_LINT_ALLOWLIST.length).toBeLessThanOrEqual(5);
    for (const entry of PRIVACY_LINT_ALLOWLIST) expect(entry.reason.length).toBeGreaterThan(10);
  });
});
