import { z } from 'zod';
import type { Json } from '../json.ts';
import type { FieldDef, FieldType, OperationDef } from './types.ts';

export function inputSchema(operation: OperationDef): z.ZodType<Record<string, Json>> {
  const shape: Record<string, z.ZodType> = {};
  for (const [name, input] of Object.entries(operation.input)) {
    if (input.kind === 'field') {
      shape[name] = fieldSchema(input.def);
      continue;
    }
    const itemShape: Record<string, z.ZodType> = {};
    for (const [field, def] of Object.entries(input.fields)) itemShape[field] = fieldSchema(def);
    shape[name] = z.array(z.strictObject(itemShape));
  }
  return z.strictObject(shape) as unknown as z.ZodType<Record<string, Json>>;
}

function fieldSchema(def: FieldDef): z.ZodType {
  const base = scalarSchema(def.type);
  return def.optional ? base.optional() : base;
}

function scalarSchema(type: FieldType): z.ZodType {
  switch (type.kind) {
    case 'string':
      return z.string();
    case 'uuid':
    case 'ref':
      return z.string().min(1);
    case 'integer':
      return z.number().int();
    case 'decimal':
      return z.number();
    case 'boolean':
      return z.boolean();
    case 'enum':
      return z.enum(type.values as [string, ...string[]]);
    case 'list':
      throw new Error('Listen von Entitäten sind als Eingabe nicht erlaubt');
  }
}
