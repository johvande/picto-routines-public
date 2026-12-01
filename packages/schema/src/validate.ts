import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';
import ajvFormats from 'ajv-formats';
import type { RoutineEditPatch } from './generated/routine-patch.js';
import type { RoutineDocument } from './generated/routine.js';
import type { SymbolMetadataRecord } from './generated/symbol.js';
import { routinePatchSchema, routineSchema, symbolSchema } from './schemas.js';

/**
 * One validation problem. Carries the JSON pointer and the rule that failed, never the
 * offending value, so it is safe to log (CLAUDE.md section 9: no routine content in logs).
 */
export interface SchemaIssue {
  path: string;
  keyword: string;
  message: string;
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; issues: SchemaIssue[] };

// ajv-formats is CommonJS: under Node's ESM the default import is module.exports, whose
// `default` is the plugin (it sets both).
const addFormats = ajvFormats.default;

const ajv = new Ajv2020({
  strict: true,
  // The patch schema uses `type: ["string", "null"]` for move-to-start.
  allowUnionTypes: true,
  allErrors: true,
});
addFormats(ajv, ['date-time', 'uri']);
// Registered by $id so the patch schema can $ref routine $defs without network access.
ajv.addSchema([routineSchema, symbolSchema, routinePatchSchema]);

function compiled<T>(id: string): ValidateFunction<T> {
  const fn = ajv.getSchema<T>(id);
  if (!fn) throw new Error(`Schema ${id} is not registered`);
  return fn;
}

const routineValidator = compiled<RoutineDocument>(routineSchema.$id);
const symbolValidator = compiled<SymbolMetadataRecord>(symbolSchema.$id);
const routinePatchValidator = compiled<RoutineEditPatch>(routinePatchSchema.$id);

function toIssues(errors: ErrorObject[] | null | undefined): SchemaIssue[] {
  return (errors ?? []).map((e) => ({
    path: e.instancePath === '' ? '/' : e.instancePath,
    keyword: e.keyword,
    message: e.message ?? e.keyword,
  }));
}

function run<T>(validator: ValidateFunction<T>, data: unknown): ValidationResult<T> {
  return validator(data)
    ? { ok: true, value: data }
    : { ok: false, issues: toIssues(validator.errors) };
}

/** Validates a routine document against `routine.schema.json` (draft 2020-12). */
export function validateRoutine(data: unknown): ValidationResult<RoutineDocument> {
  return run(routineValidator, data);
}

/** Validates a symbol metadata record against `symbol.schema.json` (draft 2020-12). */
export function validateSymbol(data: unknown): ValidationResult<SymbolMetadataRecord> {
  return run(symbolValidator, data);
}

/**
 * Validator for a caller-supplied JSON Schema (draft 2020-12), for example an LLM stage
 * output schema with a closed vocabulary filled in at runtime (S-12). Each call compiles on
 * its own Ajv instance, so two schemas with the same `$id` never collide; callers compile
 * once and keep the function. Issues carry paths and rules only, like the other validators.
 */
export function createSchemaValidator<T>(
  schema: Record<string, unknown>,
): (data: unknown) => ValidationResult<T> {
  const own = new Ajv2020({ strict: true, allowUnionTypes: true, allErrors: true });
  addFormats(own, ['date-time', 'uri']);
  const validator = own.compile<T>(schema);
  return (data) => run(validator, data);
}

/** Validates an edit patch against `routine-patch.schema.json` (draft 2020-12). */
export function validateRoutinePatch(data: unknown): ValidationResult<RoutineEditPatch> {
  return run(routinePatchValidator, data);
}
