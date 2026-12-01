import { describe, expect, it } from 'vitest';
import example from '../examples/nl-BE-ochtend.routine.json' with { type: 'json' };
import { createMigrator, MigrationError, type Migration } from './framework.js';
import { migrateRoutine, routineMigrator } from './routine.js';

const noOp: Migration = {
  from: '0.9.0',
  to: '1.0.0',
  migrate: (doc) => ({ ...doc, schemaVersion: '1.0.0' }),
};

describe('createMigrator', () => {
  // The framework on its own: a registry whose current version is 1.0.0.
  const current = { ...example, schemaVersion: '1.0.0' };

  it('runs a no-op migration from an older schemaVersion to the current one', () => {
    const migrator = createMigrator('1.0.0', [noOp]);
    const old = { ...example, schemaVersion: '0.9.0' };
    const migrated = migrator.migrate(old);
    expect(migrated).toEqual(current);
    expect(old.schemaVersion).toBe('0.9.0');
  });

  it('returns a current document unchanged', () => {
    expect(createMigrator('1.0.0', [noOp]).migrate(current)).toEqual(current);
  });

  it('fails with a typed error on unknown or missing versions', () => {
    const migrator = createMigrator('1.0.0', [noOp]);
    expect(() => migrator.migrate({ schemaVersion: '0.1.0' })).toThrow(MigrationError);
    expect(() => migrator.migrate({ schemaVersion: '2.0.0' })).toThrow(/unknown-schema-version/);
    expect(() => migrator.migrate({})).toThrow(/missing-schema-version/);
    expect(() => migrator.migrate(null)).toThrow(/missing-schema-version/);
  });

  it('fails when a migration does not move to its declared version', () => {
    const stuck: Migration = { from: '0.9.0', to: '1.0.0', migrate: (doc) => doc };
    expect(() => createMigrator('1.0.0', [stuck]).migrate({ schemaVersion: '0.9.0' })).toThrow(
      /version-not-advanced/,
    );
  });

  it('rejects an invalid registry', () => {
    expect(() => createMigrator('1.0.0', [noOp, noOp])).toThrow(/Two migrations/);
    expect(() => createMigrator('1.0.0', [{ ...noOp, to: '0.9.0' }])).toThrow(/does not change/);
    expect(() => createMigrator('1.0.0', [{ ...noOp, from: '1.0.0', to: '1.1.0' }])).toThrow(
      /current version/,
    );
  });
});

describe('routine migrations', () => {
  it('target the current routine schemaVersion', () => {
    expect(routineMigrator.currentVersion).toBe('1.1.0');
  });

  it('migrate and validate a stored routine', () => {
    expect(migrateRoutine(example).ok).toBe(true);
  });

  // 1.1.0 adds the optional steps[].conceptFromHint (S23b-0). A 1.0.0 document only gets the
  // new version: its steps stay without the field, which reads as "not from the hint".
  it('read a stored 1.0.0 routine as 1.1.0 with its steps unchanged', () => {
    const old = { ...example, schemaVersion: '1.0.0' };
    const result = migrateRoutine(old);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.schemaVersion).toBe('1.1.0');
    expect(result.value.steps).toEqual(example.steps);
    expect(result.value.steps.some((s) => 'conceptFromHint' in s)).toBe(false);
    expect(old.schemaVersion).toBe('1.0.0');
  });
});
