/**
 * Migration framework keyed on `schemaVersion` (DM-02). A stored document is read as
 * unknown JSON, stepped through the registered migrations until it reaches the current
 * schema version, and only then validated. Each migration moves a document from exactly
 * one version to the next one.
 */

/** A JSON object of any schema version. Migrations do not trust its shape. */
export type VersionedDocument = { schemaVersion: string } & Record<string, unknown>;

export interface Migration {
  from: string;
  to: string;
  migrate(doc: VersionedDocument): VersionedDocument;
}

export type MigrationErrorCode =
  'missing-schema-version' | 'unknown-schema-version' | 'version-not-advanced';

export class MigrationError extends Error {
  constructor(
    readonly code: MigrationErrorCode,
    readonly schemaVersion: string | undefined,
  ) {
    super(`Migration failed (${code}) at schemaVersion ${schemaVersion ?? '<none>'}`);
    this.name = 'MigrationError';
  }
}

export interface Migrator {
  readonly currentVersion: string;
  /** Returns the document at `currentVersion`. Does not mutate the input. */
  migrate(doc: unknown): VersionedDocument;
}

function isVersioned(doc: unknown): doc is VersionedDocument {
  return (
    typeof doc === 'object' &&
    doc !== null &&
    !Array.isArray(doc) &&
    typeof (doc as { schemaVersion?: unknown }).schemaVersion === 'string'
  );
}

export function createMigrator(currentVersion: string, migrations: readonly Migration[]): Migrator {
  const byFrom = new Map<string, Migration>();
  for (const m of migrations) {
    if (m.from === m.to) throw new Error(`Migration ${m.from} -> ${m.to} does not change version`);
    if (m.from === currentVersion) {
      throw new Error(`Migration from the current version ${currentVersion} is not allowed`);
    }
    if (byFrom.has(m.from)) throw new Error(`Two migrations start at ${m.from}`);
    byFrom.set(m.from, m);
  }

  return {
    currentVersion,
    migrate(input) {
      if (!isVersioned(input)) throw new MigrationError('missing-schema-version', undefined);
      let doc: VersionedDocument = structuredClone(input);
      const seen = new Set<string>();
      while (doc.schemaVersion !== currentVersion) {
        const step = byFrom.get(doc.schemaVersion);
        if (!step) throw new MigrationError('unknown-schema-version', doc.schemaVersion);
        if (seen.has(step.from)) throw new MigrationError('version-not-advanced', step.from);
        seen.add(step.from);
        const next = step.migrate(doc);
        if (next.schemaVersion !== step.to) {
          throw new MigrationError('version-not-advanced', next.schemaVersion);
        }
        doc = next;
      }
      return doc;
    },
  };
}
