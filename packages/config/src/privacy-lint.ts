// Privacy lint (DM-04, S-20): fails on diagnosis-like column or field names. No diagnosis,
// condition or health field may exist in any schema, table or type (CLAUDE.md section 9).
// Checked: identifiers in SQL files (comments and string literals skipped), property names
// in JSON Schema files, and field names in TypeScript type definitions (interface and type
// literal members including method signatures, class fields, constructor parameter
// properties, get and set accessors, literal keys of Record and mapped types, enum names and
// members, and the `properties` of JSON Schemas written in TypeScript). Runs in the CI test
// step (privacy-lint.test.ts) and as `pnpm privacy:lint`.
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';

export interface PrivacyFinding {
  /** Repo-relative path with forward slashes. */
  file: string;
  line: number;
  name: string;
  /** The deny-list term the name matched. */
  term: string;
}

/**
 * Stems matched anywhere inside a word, so `childdiagnosis` and `medicatie` are caught.
 * English and Dutch forms; Dutch forms that share an English stem are covered by it.
 */
const STEMS = [
  'diagnos',
  'autis',
  'adhd',
  'disabilit',
  'handicap',
  'medic',
  'medisch',
  'health',
  'gezondheid',
  'therap',
  'disorder',
  'stoornis',
  'aandoening',
  'syndrom',
  'syndroom',
  'symptom',
  'symptoom',
  'illness',
  'ziekte',
  'beperking',
] as const;

/** Short or common terms, matched only as a whole word (`iq` but not `liquid`). */
const WORDS = [
  'iq',
  'asd',
  'condition',
  'conditions',
  'disease',
  'treatment',
  'behandeling',
  'patient',
  'patiënt',
] as const;

/**
 * Names that match a term but are not personal data. Keep this list small and explicit:
 * every entry names the file, the field and why it is allowed.
 */
export const PRIVACY_LINT_ALLOWLIST: readonly { file: string; name: string; reason: string }[] = [
  {
    file: 'apps/api/src/app.ts',
    name: 'healthTimeoutMs',
    reason: 'Timeout of the /health/dependencies service check, not personal data.',
  },
  {
    file: 'infra/src/compose-policy.ts',
    name: 'healthcheck',
    reason: 'Docker Compose service healthcheck key, not personal data.',
  },
  {
    file: 'packages/renderer/src/typst/engine.ts',
    name: 'diagnostics',
    reason: 'Typst compiler diagnostics on TypstCompileError, not personal data.',
  },
];

/** Splits an identifier into lower-case words: snake_case, kebab-case and camelCase. */
export function identifierWords(name: string): string[] {
  return name
    .replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '')
    .map((w) => w.normalize('NFC').toLowerCase());
}

/** The deny-list term a name matches, or undefined. */
export function matchTerm(name: string): string | undefined {
  for (const word of identifierWords(name)) {
    const stem = STEMS.find((s) => word.includes(s));
    if (stem) return stem;
    const whole = WORDS.find((w) => w === word);
    if (whole) return whole;
  }
  return undefined;
}

function finding(file: string, line: number, name: string): PrivacyFinding[] {
  const term = matchTerm(name);
  return term === undefined ? [] : [{ file, line, name, term }];
}

const lineAt = (text: string, index: number) => text.slice(0, index).split('\n').length;

/**
 * One left-to-right pass over the SQL tokens that can hide others: quoted identifiers (kept),
 * comments and string literals (plain, E'...' and dollar-quoted; blanked). A single pass, so
 * a `--` inside a string does not swallow the rest of the line.
 */
const SQL_SKIPPED =
  /("(?:[^"]|"")*")|--[^\n]*|\/\*[\s\S]*?\*\/|(?<![\p{L}\p{N}_])[Ee]'(?:[^'\\]|\\[\s\S]|'')*'|'(?:[^']|'')*'|\$([\p{L}_][\p{L}\p{N}_]*)?\$[\s\S]*?\$\2\$/gu;

/** Replaces SQL comments and string literals with spaces, keeping line breaks. */
function stripSql(sql: string): string {
  return sql.replace(SQL_SKIPPED, (match, quoted: string | undefined) =>
    quoted === undefined ? match.replace(/[^\n]/g, ' ') : match,
  );
}

export function lintSql(sql: string, file: string): PrivacyFinding[] {
  const text = stripSql(sql);
  const identifier = /"((?:[^"]|"")+)"|([\p{L}_][\p{L}\p{N}_$]*)/gu;
  const findings: PrivacyFinding[] = [];
  for (const m of text.matchAll(identifier)) {
    const name = m[1]?.replace(/""/g, '"') ?? m[2] ?? '';
    findings.push(...finding(file, lineAt(text, m.index), name));
  }
  return findings;
}

export function lintJsonSchema(json: string, file: string): PrivacyFinding[] {
  const findings: PrivacyFinding[] = [];
  const lineOf = (name: string) => {
    const quoted = JSON.stringify(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const index = json.search(new RegExp(`${quoted}\\s*:`));
    return index >= 0 ? lineAt(json, index) : 1;
  };
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (typeof node !== 'object' || node === null) return;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'properties' && typeof value === 'object' && value !== null) {
        for (const name of Object.keys(value)) findings.push(...finding(file, lineOf(name), name));
      }
      walk(value);
    }
  };
  walk(JSON.parse(json));
  return findings;
}

const literalText = (node: ts.Node): string | undefined =>
  ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : undefined;

/** Name of a property, including computed keys written as a string (`['diagnosis']`). */
const propertyName = (name: ts.PropertyName): string | undefined =>
  ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isPrivateIdentifier(name)
    ? name.text
    : ts.isComputedPropertyName(name)
      ? literalText(name.expression)
      : undefined;

/** The string literals of a type written as `'a'` or `'a' | 'b'`; other types give none. */
function literalKeys(type: ts.TypeNode | undefined): ts.StringLiteral[] {
  if (!type) return [];
  const members = ts.isUnionTypeNode(type) ? type.types : [type];
  return members.flatMap((m) =>
    ts.isLiteralTypeNode(m) && ts.isStringLiteral(m.literal) ? [m.literal] : [],
  );
}

/** The string literal keys of `Record<'a' | 'b', T>`. */
function recordKeys(node: ts.TypeReferenceNode): ts.StringLiteral[] {
  if (!ts.isIdentifier(node.typeName) || node.typeName.text !== 'Record') return [];
  return literalKeys(node.typeArguments?.[0]);
}

/** Literal keys of a mapped type: `{ [K in 'a' | 'b']: T }` and `{ [K in X as 'a']: T }`. */
const mappedKeys = (node: ts.MappedTypeNode): ts.StringLiteral[] => [
  ...literalKeys(node.typeParameter.constraint),
  ...literalKeys(node.nameType),
];

/**
 * A constructor parameter that declares a class field (`constructor(private x: T)`, also
 * with `public`, `protected`, `readonly` or `override`).
 */
const isParameterProperty = (node: ts.ParameterDeclaration): boolean =>
  ts.isParameterPropertyDeclaration(node, node.parent);

/** True for an object literal that is the value of a `properties:` key (a JSON Schema). */
function isSchemaProperties(node: ts.Node): boolean {
  const parent = node.parent;
  return (
    ts.isObjectLiteralExpression(node) &&
    parent !== undefined &&
    ts.isPropertyAssignment(parent) &&
    propertyName(parent.name) === 'properties'
  );
}

export function lintTypeScript(code: string, file: string): PrivacyFinding[] {
  const kind = file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, kind);
  const findings: PrivacyFinding[] = [];
  const check = (name: ts.PropertyName) => {
    const text = propertyName(name);
    if (text === undefined) return;
    const { line } = source.getLineAndCharacterOfPosition(name.getStart(source));
    findings.push(...finding(file, line + 1, text));
  };
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertySignature(node) ||
      ts.isPropertyDeclaration(node) ||
      ts.isMethodSignature(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node) ||
      ts.isEnumDeclaration(node) ||
      ts.isEnumMember(node)
    ) {
      check(node.name);
    }
    if (ts.isParameter(node) && ts.isIdentifier(node.name) && isParameterProperty(node)) {
      check(node.name);
    }
    if (ts.isTypeReferenceNode(node)) recordKeys(node).forEach((key) => check(key));
    if (ts.isMappedTypeNode(node)) mappedKeys(node).forEach((key) => check(key));
    if (
      (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) &&
      isSchemaProperties(node.parent)
    ) {
      check(node.name);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return findings;
}

const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.turbo', '.git']);
const SCANNED_TOP_DIRS = ['apps', 'packages', 'evals', 'infra', 'scripts', 'config'];

async function* walkFiles(dir: string): AsyncGenerator<string> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) yield* walkFiles(join(dir, entry.name));
    } else if (entry.isFile()) {
      yield join(dir, entry.name);
    }
  }
}

function linterFor(path: string): ((text: string, file: string) => PrivacyFinding[]) | undefined {
  if (path.endsWith('.sql')) return lintSql;
  if (path.endsWith('.schema.json')) return lintJsonSchema;
  if (/\.(?:ts|tsx|mts|cts)$/.test(path)) return lintTypeScript;
  return undefined;
}

/** All findings in the repository, minus the allowlist. */
export async function lintRepo(
  root: string,
  { allowlist = PRIVACY_LINT_ALLOWLIST }: { allowlist?: typeof PRIVACY_LINT_ALLOWLIST } = {},
): Promise<PrivacyFinding[]> {
  const allowed = (f: PrivacyFinding) =>
    allowlist.some((a) => a.file === f.file && a.name === f.name);
  const findings: PrivacyFinding[] = [];
  for (const top of SCANNED_TOP_DIRS) {
    for await (const path of walkFiles(join(root, top))) {
      const lint = linterFor(path);
      if (!lint) continue;
      const file = relative(root, path).split(sep).join('/');
      findings.push(...lint(await readFile(path, 'utf8'), file));
    }
  }
  return findings.filter((f) => !allowed(f));
}
