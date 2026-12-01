import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validateSymbol, type ConceptId, type SymbolMetadataRecord } from '@picto/schema';
import { sha256Hex, type AssetStore } from './assets.js';
import type { ConceptListEntry } from './concepts.js';
import type { SymbolRepository } from './repository.js';
import type { BundleSymbol, ConceptMapping, ImportReport, SymbolBundle } from './types.js';

// Shared import pipeline for every adapter (docs/symbol-set-spec.md section 3). Adapters
// only read their bundle; validation, mapping, storage and the report happen here.

export class ImportValidationError extends Error {
  override name = 'ImportValidationError';
  /** Symbol IDs and schema paths only, never keyword text, so it is safe to log. */
  constructor(readonly issues: string[]) {
    super(`Import rejected: ${issues.length} problem(s): ${issues.slice(0, 10).join('; ')}`);
  }
}

export class ImportConflictError extends Error {
  override name = 'ImportConflictError';
  constructor(setId: string, setVersion: string) {
    super(
      `Symbol set ${setId} ${setVersion} is already imported from a different bundle. ` +
        'Versions are immutable: import the new bundle under a new version.',
    );
  }
}

export interface ImportDeps {
  repo: SymbolRepository;
  assets: AssetStore;
  /** Directory for `<setId>-<setVersion>-report.json`. */
  reportDir: string;
  now?: () => Date;
}

export const reportFileName = (setId: string, setVersion: string) =>
  `${setId}-${setVersion}-report.json`;

const CONTENT_TYPES = { svg: 'image/svg+xml', png: 'image/png' } as const;

const language = (locale: string) => locale.split('-')[0] ?? locale;
/** NFC, trimmed, inner whitespace (any script's, incl. no-break space) collapsed to one space. */
const normaliseTerm = (term: string) => term.normalize('NFC').trim().replace(/\s+/gu, ' ');
const termKey = (term: string, locale: string) => normaliseTerm(term).toLocaleLowerCase(locale);

// Same patterns as symbol.schema.json, checked before a locale reaches toLocaleLowerCase.
const LOCALE = /^[a-z]{2,3}(-[A-Z]{2})?$/;
const SET_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// Set versions and symbol IDs become object keys, public URLs and file names: keep them
// to a safe set (IDs, not user text). Adapters turn other source names into such IDs.
const SAFE_ID = /^[A-Za-z0-9](?:[A-Za-z0-9_-]|\.(?!\.))*$/;

/** JSON with sorted object keys, so the checksum does not depend on key order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

const byString = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function normaliseKeywords(keywords: Record<string, string[]>): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(keywords).map(([locale, terms]) => [locale, terms.map(normaliseTerm)]),
  );
}

export function sourceChecksum(bundle: SymbolBundle): string {
  const symbols = [...bundle.symbols]
    .sort((a, b) => byString(a.symbolId, b.symbolId))
    .map((s) => ({
      symbolId: s.symbolId,
      asset: { format: s.asset.format, sha256: sha256Hex(s.asset.bytes) },
      conceptIds: s.conceptIds,
      mappingReviewed: s.mappingReviewed,
      keywords: normaliseKeywords(s.keywords),
      tags: s.tags,
    }));
  return createHash('sha256')
    .update(canonical({ set: bundle.set, symbols }))
    .digest('hex');
}

/** Index of concept label and synonym terms per language, for exact keyword mapping. */
function termIndex(concepts: ConceptListEntry[]): Map<string, Set<ConceptId>> {
  const index = new Map<string, Set<ConceptId>>();
  for (const c of concepts) {
    if (c.deprecated) continue;
    for (const [locale, l] of Object.entries(c.labels)) {
      for (const term of [l.label, ...l.synonyms]) {
        const key = `${language(locale)}\u0000${termKey(term, locale)}`;
        index.set(key, (index.get(key) ?? new Set()).add(c.id));
      }
    }
  }
  return index;
}

function mapSymbol(
  s: BundleSymbol,
  known: Map<ConceptId, ConceptListEntry>,
  index: Map<string, Set<ConceptId>>,
  issues: string[],
): ConceptMapping[] {
  if (s.conceptIds && s.conceptIds.length > 0) {
    for (const id of s.conceptIds) {
      if (!known.has(id)) issues.push(`${s.symbolId}: unknown concept ${id}`);
    }
    return [...new Set(s.conceptIds)].map((conceptId) => ({
      symbolId: s.symbolId,
      conceptId,
      method: 'adapter',
      confidence: 1,
      reviewed: s.mappingReviewed === true,
    }));
  }
  const found = new Set<ConceptId>();
  for (const [locale, terms] of Object.entries(s.keywords)) {
    if (!LOCALE.test(locale)) {
      issues.push(`${s.symbolId}: invalid keyword locale`);
      continue;
    }
    for (const term of terms) {
      for (const id of index.get(`${language(locale)}\u0000${termKey(term, locale)}`) ?? [])
        found.add(id);
    }
  }
  return [...found].sort(byString).map((conceptId) => ({
    symbolId: s.symbolId,
    conceptId,
    method: 'keyword',
    confidence: 1,
    reviewed: false,
  }));
}

export async function importBundle(bundle: SymbolBundle, deps: ImportDeps): Promise<ImportReport> {
  const { setId, setVersion, licence } = bundle.set;
  const concepts = await deps.repo.listConcepts();
  const known = new Map(concepts.map((c) => [c.id, c]));
  const index = termIndex(concepts);
  const issues: string[] = [];
  if (!SET_ID.test(setId)) issues.push('set: invalid set ID');
  if (!SAFE_ID.test(setVersion) || setVersion.length > 40) issues.push('set: invalid set version');
  if (issues.length > 0) throw new ImportValidationError(issues);

  const seen = new Set<string>();
  for (const s of bundle.symbols) {
    if (!SAFE_ID.test(s.symbolId)) issues.push(`symbol ${seen.size + 1}: invalid symbol ID`);
    else if (seen.has(s.symbolId)) issues.push(`${s.symbolId}: duplicate symbol ID`);
    seen.add(s.symbolId);
  }
  if (issues.length > 0) throw new ImportValidationError(issues);

  const records: SymbolMetadataRecord[] = [];
  const mappings: ConceptMapping[] = [];
  const assetsToWrite: { key: string; bytes: Uint8Array; contentType: string }[] = [];

  for (const s of [...bundle.symbols].sort((a, b) => byString(a.symbolId, b.symbolId))) {
    const symbolMappings = mapSymbol(s, known, index, issues);
    // No concept: not stored (a record needs one), listed in the report as unmapped.
    if (symbolMappings.length === 0) continue;
    const conceptIds = symbolMappings.map((m) => m.conceptId);
    const key = `${setId}/${setVersion}/${s.symbolId}.${s.asset.format}`;
    const candidate = {
      schemaVersion: '1.0.0',
      setId,
      setVersion,
      symbolId: s.symbolId,
      asset: { path: `symbols/${key}`, format: s.asset.format, sha256: sha256Hex(s.asset.bytes) },
      licence,
      conceptIds,
      keywords: normaliseKeywords(s.keywords),
      tags: {
        category: s.tags.category ?? known.get(conceptIds[0] ?? '')?.category ?? '',
        ...(s.tags.partOfDay ? { partOfDay: s.tags.partOfDay } : {}),
        colour: s.tags.colour,
      },
    };
    // Boundary: symbol import (CLAUDE.md section 6). Any invalid record fails the import.
    const result = validateSymbol(candidate);
    if (!result.ok) {
      for (const issue of result.issues)
        issues.push(`${s.symbolId}: ${issue.path} ${issue.keyword}`);
      continue;
    }
    records.push(result.value);
    mappings.push(...symbolMappings);
    assetsToWrite.push({ key, bytes: s.asset.bytes, contentType: CONTENT_TYPES[s.asset.format] });
  }
  if (issues.length > 0) throw new ImportValidationError(issues);

  const checksum = sourceChecksum(bundle);
  const existing = await deps.repo.findSet(setId, setVersion);
  if (existing && existing.sourceChecksum !== checksum)
    throw new ImportConflictError(setId, setVersion);

  const run: ImportReport['run'] = { outcome: 'unchanged', assetsWritten: 0, assetsUnchanged: 0 };
  let importedAt = existing?.importedAt;
  if (!importedAt) {
    // Assets first: puts are idempotent, so a failed DB write can simply be rerun.
    for (const a of assetsToWrite) {
      const outcome = await deps.assets.put(a.key, a.bytes, a.contentType);
      if (outcome === 'written') run.assetsWritten += 1;
      else run.assetsUnchanged += 1;
    }
    importedAt = (deps.now ?? (() => new Date()))();
    await deps.repo.insertSet({
      info: bundle.set,
      sourceChecksum: checksum,
      importedAt,
      records,
      mappings,
    });
    run.outcome = 'imported';
  }

  // The report describes what is stored, so a rerun after a concept list change still
  // reports the real mappings, and lists the symbols whose mapping the list has outgrown.
  const storedRecords = await deps.repo.listSymbols(setId, setVersion);
  const storedMappings = await deps.repo.listMappings(setId, setVersion);
  const storedIds = new Set(storedRecords.map((r) => r.symbolId));
  const signature = (list: ConceptMapping[], symbolId: string) =>
    list
      .filter((m) => m.symbolId === symbolId)
      .map((m) => `${m.method}:${m.conceptId}`)
      .sort(byString)
      .join(',');

  const report: ImportReport = {
    setId,
    setVersion,
    sourceChecksum: checksum,
    importedAt: importedAt.toISOString(),
    counts: {
      symbols: bundle.symbols.length,
      stored: storedRecords.length,
      unmapped: bundle.symbols.length - storedRecords.length,
      mappings: storedMappings.length,
      reviewedMappings: storedMappings.filter((m) => m.reviewed).length,
    },
    unmappedSymbols: [...seen].filter((id) => !storedIds.has(id)).sort(byString),
    mappingsOutOfDate: [...seen]
      .filter((id) => signature(mappings, id) !== signature(storedMappings, id))
      .sort(byString),
    conceptsWithoutSymbols: conceptsWithoutSymbols(concepts, storedRecords),
    licence: existing?.info.licence ?? licence,
    embeddings: {
      computed: 0,
      pending: storedRecords.reduce((n, r) => n + Object.keys(r.keywords).length, 0),
    },
    run,
  };
  await writeReport(deps.reportDir, report);
  return report;
}

function conceptsWithoutSymbols(
  concepts: ConceptListEntry[],
  records: SymbolMetadataRecord[],
): Record<string, ConceptId[]> {
  const covered = new Map<string, Set<ConceptId>>();
  for (const r of records) {
    for (const locale of Object.keys(r.keywords)) {
      const set = covered.get(language(locale)) ?? new Set<ConceptId>();
      for (const id of r.conceptIds) set.add(id);
      covered.set(language(locale), set);
    }
  }
  const result: Record<string, ConceptId[]> = {};
  for (const c of concepts) {
    if (c.deprecated) continue;
    for (const locale of Object.keys(c.labels)) {
      if (covered.get(language(locale))?.has(c.id)) continue;
      (result[locale] ??= []).push(c.id);
    }
  }
  const sorted: Record<string, ConceptId[]> = {};
  for (const locale of Object.keys(result).sort(byString)) {
    sorted[locale] = (result[locale] ?? []).sort(byString);
  }
  return sorted;
}

async function writeReport(dir: string, report: ImportReport): Promise<void> {
  const { run: _run, ...persisted } = report;
  void _run;
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, reportFileName(report.setId, report.setVersion)),
    `${JSON.stringify(persisted, null, 2)}\n`,
  );
}
