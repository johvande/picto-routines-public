import type { RoutineDocument } from '../src/generated/routine.js';
import { ROUTINE_SCHEMA_VERSION } from '../src/schemas.js';
import { validateRoutine, type ValidationResult } from '../src/validate.js';
import { createMigrator, type Migration } from './framework.js';

/**
 * Routine migrations, oldest first. When the routine schema version is bumped, add
 * `{ from, to, migrate }` here with a test next to it.
 */
export const routineMigrations: readonly Migration[] = [
  // 1.1.0 adds the optional steps[].conceptFromHint (S23b-0). Without it a step reads as
  // "concept not from the hint", so a 1.0.0 document only gets the new version.
  { from: '1.0.0', to: '1.1.0', migrate: (doc) => ({ ...doc, schemaVersion: '1.1.0' }) },
];

export const routineMigrator = createMigrator(ROUTINE_SCHEMA_VERSION, routineMigrations);

/** For stored routines (JSONB reads): migrate to the current version, then validate. */
export function migrateRoutine(doc: unknown): ValidationResult<RoutineDocument> {
  return validateRoutine(routineMigrator.migrate(doc));
}
