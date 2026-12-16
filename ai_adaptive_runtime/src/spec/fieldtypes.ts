import { SpecError } from '../errors.ts';
import type { FieldDef, FieldType } from './types.ts';

const SCALARS: Record<string, FieldType> = {
  String: { kind: 'string' },
  Integer: { kind: 'integer' },
  Boolean: { kind: 'boolean' },
  UUID: { kind: 'uuid' },
};

export function parseFieldType(source: string): FieldDef {
  let text = source.trim();
  const optional = text.endsWith('?');
  if (optional) text = text.slice(0, -1).trim();
  const scalar = SCALARS[text];
  if (scalar) return { type: scalar, optional };
  const decimal = /^Decimal\((\d+)\)$/.exec(text);
  if (decimal) return { type: { kind: 'decimal', scale: Number(decimal[1]) }, optional };
  const enumeration = /^enum\s*\[(.*)\]$/.exec(text);
  if (enumeration) {
    const values = enumeration[1]!.split(',').map((value) => value.trim()).filter((value) => value.length > 0);
    if (values.length === 0) throw new SpecError(`enum ohne Werte: ${source}`);
    return { type: { kind: 'enum', values }, optional };
  }
  const ref = /^ref\s+([A-Z][A-Za-z0-9]*)$/.exec(text);
  if (ref) return { type: { kind: 'ref', entity: ref[1]! }, optional };
  const list = /^([A-Z][A-Za-z0-9]*)\[\]$/.exec(text);
  if (list) return { type: { kind: 'list', entity: list[1]! }, optional };
  throw new SpecError(`unbekannter Typ ${source}`);
}

export function describeType(type: FieldType): string {
  switch (type.kind) {
    case 'string':
      return 'String';
    case 'integer':
      return 'Integer';
    case 'boolean':
      return 'Boolean';
    case 'uuid':
      return 'UUID';
    case 'decimal':
      return `Decimal(${type.scale})`;
    case 'enum':
      return `enum [${type.values.join(', ')}]`;
    case 'ref':
      return `ref ${type.entity}`;
    case 'list':
      return `${type.entity}[]`;
  }
}
