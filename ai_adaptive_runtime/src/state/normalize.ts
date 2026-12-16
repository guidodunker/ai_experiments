import { ExecutionError } from '../errors.ts';
import { roundTo } from '../expr/evaluate.ts';
import { isRecord, type Json } from '../json.ts';
import { describeType } from '../spec/fieldtypes.ts';
import type { FieldType, Spec } from '../spec/types.ts';

export type RefExists = (type: string, id: string) => boolean;

export function normalizeEntity(spec: Spec, type: string, data: Record<string, Json>, refExists: RefExists): Record<string, Json> {
  const entity = spec.entities[type];
  if (!entity) throw new ExecutionError(`Unbekannte Entität ${type}`);
  for (const key of Object.keys(data)) {
    if (!(key in entity.fields)) throw new ExecutionError(`${type}: unbekanntes Feld ${key}`);
  }
  const result: Record<string, Json> = {};
  for (const [name, field] of Object.entries(entity.fields)) {
    const value = data[name] ?? null;
    if (value === null) {
      if (!field.optional) throw new ExecutionError(`${type}.${name} fehlt`);
      result[name] = null;
      continue;
    }
    result[name] = normalizeValue(spec, `${type}.${name}`, field.type, value, refExists);
  }
  return result;
}

function normalizeValue(spec: Spec, path: string, type: FieldType, value: Json, refExists: RefExists): Json {
  switch (type.kind) {
    case 'string':
      if (typeof value === 'string') return value;
      break;
    case 'uuid':
      if (typeof value === 'string' && value.length > 0) return value;
      break;
    case 'integer':
      if (typeof value === 'number' && Number.isInteger(value)) return value;
      break;
    case 'boolean':
      if (typeof value === 'boolean') return value;
      break;
    case 'decimal':
      if (typeof value === 'number' && Number.isFinite(value)) return roundTo(value, type.scale);
      break;
    case 'enum':
      if (typeof value === 'string' && type.values.includes(value)) return value;
      break;
    case 'ref':
      if (typeof value === 'string') {
        if (!refExists(type.entity, value)) throw new ExecutionError(`${path}: ${type.entity} ${value} existiert nicht`);
        return value;
      }
      break;
    case 'list':
      if (Array.isArray(value)) {
        return value.map((item) => {
          if (!isRecord(item)) throw new ExecutionError(`${path}: Listeneintrag ist kein Objekt`);
          return normalizeEntity(spec, type.entity, item, refExists);
        });
      }
      break;
  }
  throw new ExecutionError(`${path}: Wert ${JSON.stringify(value)} passt nicht zu Typ ${describeType(type)}`);
}
