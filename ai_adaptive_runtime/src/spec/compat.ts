import { describeType } from './fieldtypes.ts';
import type { FieldDef, FieldType, Spec } from './types.ts';

/** Unterschiede, die gespeicherte Daten ungültig machen würden; der MVP migriert keine Daten. */
export function incompatibilities(previous: Spec, next: Spec): string[] {
  const problems: string[] = [];
  for (const [name, entity] of Object.entries(previous.entities)) {
    const successor = next.entities[name];
    if (!successor) {
      problems.push(`Entität ${name} entfernt`);
      continue;
    }
    if (successor.embedded !== entity.embedded) problems.push(`Entität ${name}: embedded geändert`);
    for (const [field, before] of Object.entries(entity.fields)) {
      const after = successor.fields[field];
      if (!after) problems.push(`${name}.${field} entfernt`);
      else if (!compatibleType(before.type, after.type) || (before.optional && !after.optional)) {
        problems.push(`${name}.${field}: ${describe(before)} → ${describe(after)}`);
      }
    }
    for (const [field, def] of Object.entries(successor.fields)) {
      if (!(field in entity.fields) && !def.optional) problems.push(`${name}.${field} ist neu und nicht optional`);
    }
  }
  return problems;
}

function compatibleType(before: FieldType, after: FieldType): boolean {
  if (before.kind === 'enum' && after.kind === 'enum') return before.values.every((value) => after.values.includes(value));
  return describeType(before) === describeType(after);
}

function describe(def: FieldDef): string {
  return `${describeType(def.type)}${def.optional ? '?' : ''}`;
}
