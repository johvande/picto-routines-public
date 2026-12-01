// Builds, writes and checks packages/renderer/fonts/ (S-15, PDF-04): the
// committed font files and licences, and coverage.md. Dev tooling only: it
// reads devDependencies (fontkit, cldr-misc-full, the font packages), so it
// is not exported from the package entry point.
import { readFileSync } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { localeRegistry } from '@picto/i18n';
import { create, type Font } from 'fontkit';
import {
  CATEGORY_ORDER,
  CHARACTER_CATEGORIES,
  fontCoverage,
  formatCodePoint,
  hasFullCoverage,
  localeCharacters,
  missingCount,
  pickDefaultFont,
  VERDICT_CATEGORIES,
  type CharacterCategory,
  type DefaultFontPick,
  type FontCoverage,
  type LocaleCoverage,
} from './coverage.js';
import {
  FALLBACK_FONT_ID,
  FONT_CANDIDATES,
  FONTS_DIR,
  fontCandidate,
  type FontCandidate,
} from './manifest.js';

const require = createRequire(import.meta.url);

export const COVERAGE_FILE = join(FONTS_DIR, 'coverage.md');
export const WRITE_COMMAND = 'pnpm --filter @picto/renderer fonts:coverage --write';
const OFL_MARKER = 'SIL Open Font License, Version 1.1';

interface PackageJson {
  version: string;
  license?: string;
}

function readJson<T>(specifier: string): T {
  return require(specifier) as T;
}

function loadFace(path: string): Font {
  const font = create(readFileSync(path));
  if ('fonts' in font) throw new Error(`${path} is a font collection, expected one face`);
  return font;
}

export interface FontSource {
  readonly font: FontCandidate;
  readonly packageVersion: string;
  /** Google Fonts release recorded by the package, for example `v27`. */
  readonly upstreamVersion: string;
  /** Copyright and reserved font name lines from the licence file. */
  readonly copyright: string;
}

async function fontSource(font: FontCandidate): Promise<FontSource> {
  const pkg = readJson<PackageJson>(`${font.package}/package.json`);
  const metadata = readJson<{ version: string }>(`${font.package}/metadata.json`);
  const licence = await readFile(require.resolve(font.licenceSource), 'utf8');
  if (!licence.includes(OFL_MARKER) || !pkg.license?.includes('OFL-1.1')) {
    throw new Error(`${font.package}: font licence is not OFL-1.1, check before use`);
  }
  const copyright =
    licence
      .split(/\r?\n\s*\r?\n/u)[0]
      ?.replace(/\s+/gu, ' ')
      .trim() ?? '';
  return {
    font,
    packageVersion: pkg.version,
    upstreamVersion: metadata.version,
    copyright,
  };
}

export interface CoverageReport {
  readonly cldrVersion: string;
  readonly sources: readonly FontSource[];
  readonly coverages: readonly FontCoverage[];
  readonly pick: DefaultFontPick;
}

/** Coverage of the committed font files in FONTS_DIR (not the package copies). */
export async function buildCoverageReport(): Promise<CoverageReport> {
  const cldrVersion = readJson<PackageJson>('cldr-misc-full/package.json').version;
  const locales = localeRegistry.locales.map(({ language, script }) => {
    const json = readJson<{ main: Record<string, { characters: Record<string, unknown> }> }>(
      `cldr-misc-full/main/${language}/characters.json`,
    );
    const characters = json.main[language]?.characters;
    if (!characters) throw new Error(`CLDR has no characters for ${language}`);
    return localeCharacters(language, script, characters);
  });

  const coverages = FONT_CANDIDATES.map((font) => {
    const faces = font.faces.map((face) => loadFace(join(FONTS_DIR, face.file)));
    return fontCoverage(font, locales, (cp) => faces.every((f) => f.hasGlyphForCodePoint(cp)));
  });

  return {
    cldrVersion,
    sources: await Promise.all(FONT_CANDIDATES.map(fontSource)),
    coverages,
    pick: pickDefaultFont(coverages, FALLBACK_FONT_ID),
  };
}

const SCRIPT_GROUPS = [
  { script: 'Latn', label: 'EU Latin' },
  { script: 'Grek', label: 'Greek' },
  { script: 'Cyrl', label: 'Cyrillic' },
] as const;

function distinctMissing(
  locales: readonly LocaleCoverage[],
  categories: readonly CharacterCategory[],
): { count: number; languages: number } {
  const missing = new Set<number>();
  let languages = 0;
  for (const locale of locales) {
    const own = categories.flatMap((category) => locale.missing[category]);
    if (own.length > 0) languages++;
    for (const cp of own) missing.add(cp);
  }
  return { count: missing.size, languages };
}

function groupCell(locales: readonly LocaleCoverage[]): string {
  const { count, languages } = distinctMissing(locales, VERDICT_CATEGORIES);
  if (count === 0) return `full (${locales.length}/${locales.length})`;
  return `${count} missing in ${languages}/${locales.length}`;
}

function punctuationCell(locales: readonly LocaleCoverage[]): string {
  const missing = new Set(locales.flatMap((locale) => locale.missing.punctuation));
  if (missing.size === 0) return 'none';
  const languages = locales.filter((locale) => locale.missing.punctuation.length > 0);
  const where =
    languages.length <= 3
      ? languages.map((locale) => locale.language).join(', ')
      : `${languages.length}/${locales.length} languages`;
  const list = [...missing].sort((a, b) => a - b).map(formatCodePoint);
  return `${list.join(', ')} (${where})`;
}

function localeCell(locale: LocaleCoverage): string {
  const count = missingCount(locale);
  if (count === 0) return 'full';
  const parts = CATEGORY_ORDER.filter((c) => locale.missing[c].length > 0).map(
    (c) => `${c} ${locale.missing[c].length}`,
  );
  return `${count} missing (${parts.join(', ')})`;
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string[] {
  return [
    `| ${header.join(' | ')} |`,
    `|${header.map(() => '---').join('|')}|`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
  ];
}

export function renderCoverageMarkdown(report: CoverageReport): string {
  const { coverages, pick, sources } = report;
  const defaultFont = fontCandidate(pick.defaultId);
  const fallbackFont = fontCandidate(pick.fallbackId);
  const languages = coverages[0]?.locales ?? [];
  const lines: string[] = [
    '# Font coverage (PDF-04, I18N-03)',
    '',
    `Generated by \`${WRITE_COMMAND}\` (S-15). Do not edit by hand: \`pnpm test\` fails when this file, the font files or the licences in this folder drift from the pinned packages.`,
    '',
    '## What is checked',
    '',
    `- Languages: the ${languages.length} locales in \`config/locales.json\`: ${languages.map((l) => l.language).join(', ')}.`,
    `- Characters per language: CLDR exemplar characters from \`cldr-misc-full\` ${report.cldrVersion} (Unicode-3.0 licence), in four categories:`,
    ...CATEGORY_ORDER.map((category) => {
      const cased = category === 'letters' || category === 'auxiliary';
      return `  - ${category}: \`${CHARACTER_CATEGORIES[category]}\`${cased ? ', plus capitals (root and locale upper-casing)' : ''}`;
    }),
    '- A character is covered when every committed face of the family (Regular 400 and Bold 700) maps each code point of its NFC form in the cmap. Strings such as Dutch `íj́` need every code point, including the combining mark.',
    `- Full coverage (the PDF-04 verdict) means nothing in ${VERDICT_CATEGORIES.join(', ')} is missing for any of the languages. Punctuation is checked and listed but does not decide the verdict (open question S15-2).`,
    '',
    '## Summary',
    '',
    ...table(
      [
        'Font',
        ...SCRIPT_GROUPS.map((g) => g.label),
        'Full coverage',
        'Punctuation gaps (not in verdict)',
      ],
      coverages.map((coverage) => [
        coverage.font.family,
        ...SCRIPT_GROUPS.map((g) =>
          groupCell(coverage.locales.filter((locale) => locale.script === g.script)),
        ),
        hasFullCoverage(coverage) ? 'yes' : 'no',
        punctuationCell(coverage.locales),
      ]),
    ),
    '',
    `Script cells count ${VERDICT_CATEGORIES.join(', ')}: \`full (n/n)\`, or the number of distinct missing code points and the languages affected.`,
    '',
    '## Per language',
    '',
    ...table(
      ['Language', 'Script', ...coverages.map((c) => c.font.family)],
      languages.map((locale, index) => [
        locale.language,
        locale.script,
        ...coverages.map((c) => {
          const entry = c.locales[index];
          return entry ? localeCell(entry) : '';
        }),
      ]),
    ),
    '',
    '## Missing characters',
    '',
  ];

  for (const coverage of coverages) {
    lines.push(`### ${coverage.font.family}`, '');
    const short = coverage.locales.filter((locale) => missingCount(locale) > 0);
    if (short.length === 0) lines.push('None.', '');
    for (const locale of short) {
      lines.push(`- **${locale.language}**`);
      for (const category of CATEGORY_ORDER) {
        const missing = locale.missing[category];
        if (missing.length > 0) {
          lines.push(`  - ${category}: ${missing.map(formatCodePoint).join(', ')}`);
        }
      }
    }
    if (short.length > 0) lines.push('');
  }

  lines.push(
    '## Default font (PDF-04 rule)',
    '',
    '> ADR-0043 (PDF-04): "verify coverage of all three; default to a child-friendly font with full EU Latin plus Greek and Cyrillic, Noto as fallback."',
    '',
    `- Default: **${defaultFont.family}**`,
    `- Fallback: **${fallbackFont.family}**`,
    `- Font stack: ${[...new Set([defaultFont.family, fallbackFont.family])].join(', ')}`,
    `- Why: ${pick.reason}`,
    '- Follow-up questions on this rule: `docs/open-questions.md`, section S-15.',
    '',
    '## Fonts and licences',
    '',
    'Files are byte-identical copies from the pinned pnpm packages. Only Regular and Bold are committed; cards use no italics.',
    '',
    ...table(
      ['Font', 'Package', 'Upstream', 'Licence', 'Copyright', 'Files'],
      sources.map((source) => [
        source.font.family,
        `\`${source.font.package}\` ${source.packageVersion}`,
        `Google Fonts ${source.upstreamVersion}`,
        `${source.font.licence} (\`${source.font.licenceFile}\`)`,
        source.copyright,
        source.font.faces.map((face) => `\`${face.file}\``).join(', '),
      ]),
    ),
    '',
  );
  return lines.join('\n');
}

interface CopyItem {
  readonly from: string;
  readonly to: string;
}

function copyItems(): CopyItem[] {
  return FONT_CANDIDATES.flatMap((font) => [
    ...font.faces.map((face) => ({
      from: require.resolve(face.source),
      to: join(FONTS_DIR, face.file),
    })),
    { from: require.resolve(font.licenceSource), to: join(FONTS_DIR, font.licenceFile) },
  ]);
}

/** Copies fonts and licences from the packages, then regenerates coverage.md. */
export async function writeFontsDir(): Promise<CoverageReport> {
  for (const item of copyItems()) {
    await mkdir(dirname(item.to), { recursive: true });
    await copyFile(item.from, item.to);
  }
  const report = await buildCoverageReport();
  await writeFile(COVERAGE_FILE, renderCoverageMarkdown(report));
  return report;
}

/** Problems that make FONTS_DIR differ from what `--write` would produce. */
export async function checkFontsDir(): Promise<string[]> {
  const problems: string[] = [];
  for (const item of copyItems()) {
    const committed = await readFile(item.to).catch(() => undefined);
    if (!committed) {
      problems.push(`missing ${item.to}`);
    } else if (!committed.equals(await readFile(item.from))) {
      problems.push(`${item.to} differs from ${item.from}`);
    }
  }
  if (problems.length > 0) return problems;

  const expected = renderCoverageMarkdown(await buildCoverageReport());
  const actual = await readFile(COVERAGE_FILE, 'utf8').catch(() => undefined);
  if (actual !== expected) problems.push(`${COVERAGE_FILE} is out of date`);
  return problems;
}
