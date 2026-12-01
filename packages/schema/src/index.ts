// One contract for LLM output, storage and renderer input (DM-02). Types are generated
// from the JSON Schemas in this package; never hand-write a parallel type.
export type {
  ConceptId,
  Label,
  Layout,
  Locale,
  Match,
  Paper,
  PartOfDay,
  Provenance,
  RoutineDocument,
  RoutineDocument as Routine,
  Step,
  SymbolRef,
  Time,
  Uuid,
} from './generated/routine.js';
export type { SymbolMetadataRecord } from './generated/symbol.js';
export type { RoutineEditPatch } from './generated/routine-patch.js';

export {
  ROUTINE_PATCH_SCHEMA_VERSION,
  ROUTINE_SCHEMA_VERSION,
  SYMBOL_SCHEMA_VERSION,
  routinePatchSchema,
  routineSchema,
  symbolSchema,
} from './schemas.js';
export {
  createSchemaValidator,
  validateRoutine,
  validateRoutinePatch,
  validateSymbol,
  type SchemaIssue,
  type ValidationResult,
} from './validate.js';
export {
  createMigrator,
  MigrationError,
  type Migration,
  type MigrationErrorCode,
  type Migrator,
  type VersionedDocument,
} from '../migrations/framework.js';
export { migrateRoutine, routineMigrations, routineMigrator } from '../migrations/routine.js';
