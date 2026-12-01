import routineSchema from '../routine.schema.json' with { type: 'json' };
import routinePatchSchema from '../routine-patch.schema.json' with { type: 'json' };
import symbolSchema from '../symbol.schema.json' with { type: 'json' };

export { routinePatchSchema, routineSchema, symbolSchema };

/** All schemas in this package, keyed by file name. The `$id` of each is unique. */
export const schemas = {
  'routine.schema.json': routineSchema,
  'symbol.schema.json': symbolSchema,
  'routine-patch.schema.json': routinePatchSchema,
} as const;

export type SchemaFile = keyof typeof schemas;

/** Current `schemaVersion` of each document kind, read from the schema `const`. */
export const ROUTINE_SCHEMA_VERSION = routineSchema.properties.schemaVersion.const;
export const SYMBOL_SCHEMA_VERSION = symbolSchema.properties.schemaVersion.const;
export const ROUTINE_PATCH_SCHEMA_VERSION = routinePatchSchema.properties.schemaVersion.const;
