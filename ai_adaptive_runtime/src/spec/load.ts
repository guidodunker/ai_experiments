import { parse } from 'yaml';
import { z } from 'zod';
import { SpecError } from '../errors.ts';
import { freeIdentifiers } from '../expr/ast.ts';
import { parseExpr } from '../expr/parser.ts';
import { hashOf, type Json } from '../json.ts';
import { parseFieldType } from './fieldtypes.ts';
import { SpecSourceSchema, type SpecSource } from './schema.ts';
import type { EntityDef, FieldDef, InputDef, InvariantDef, OperationDef, PolicyDef, RuleDef, ScenarioDef, Spec } from './types.ts';

export function parseSpec(source: string): Spec {
  let data: unknown;
  try {
    data = parse(source);
  } catch (error) {
    throw new SpecError(`Spezifikation ist kein gültiges YAML: ${(error as Error).message}`);
  }
  const parsed = SpecSourceSchema.safeParse(data);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join('.') || '(Wurzel)'}: ${issue.message}`);
    throw new SpecError(`Spezifikation ungültig:\n${z.prettifyError(parsed.error)}`, details);
  }
  const raw = parsed.data;
  const errors: string[] = [];
  const attempt = <T>(context: string, build: () => T): T | undefined => {
    try {
      return build();
    } catch (error) {
      errors.push(`${context}: ${(error as Error).message}`);
      return undefined;
    }
  };

  const entities: Record<string, EntityDef> = {};
  for (const [name, definition] of Object.entries(raw.entities)) {
    const fields: Record<string, FieldDef> = {};
    for (const [field, type] of Object.entries(definition)) {
      if (field === 'embedded') continue;
      if (field === 'id') {
        errors.push(`entity ${name}: id ist reserviert`);
        continue;
      }
      if (typeof type !== 'string') {
        errors.push(`entity ${name}.${field}: Typ als Text erwartet`);
        continue;
      }
      const def = attempt(`entity ${name}.${field}`, () => parseFieldType(type));
      if (def) fields[field] = def;
    }
    entities[name] = { name, embedded: definition.embedded === true, fields };
  }
  for (const entity of Object.values(entities)) {
    for (const [field, def] of Object.entries(entity.fields)) {
      if (def.type.kind !== 'ref' && def.type.kind !== 'list') continue;
      const target = entities[def.type.entity];
      if (!target) errors.push(`entity ${entity.name}.${field}: Entität ${def.type.entity} unbekannt`);
      else if (def.type.kind === 'ref' && target.embedded) errors.push(`entity ${entity.name}.${field}: ref auf eingebettete Entität ${target.name}`);
      else if (def.type.kind === 'list' && !target.embedded) errors.push(`entity ${entity.name}.${field}: Liste braucht eine eingebettete Entität (embedded: true)`);
    }
  }
  const rootEntities = new Set(Object.values(entities).filter((entity) => !entity.embedded).map((entity) => entity.name));

  const rules: Record<string, RuleDef> = {};
  for (const [name, rule] of Object.entries(raw.rules)) {
    for (const entity of rule.appliesTo) if (!entities[entity]) errors.push(`rule ${name}: appliesTo ${entity} unbekannt`);
    rules[name] = { name, appliesTo: rule.appliesTo, text: rule.text };
  }

  const operations: Record<string, OperationDef> = {};
  for (const [name, operation] of Object.entries(raw.operations)) {
    const input: Record<string, InputDef> = {};
    for (const [field, type] of Object.entries(operation.input)) {
      const def = attempt(`operation ${name}.input.${field}`, () => parseInput(type));
      if (def) input[field] = def;
    }
    operations[name] = {
      name,
      input,
      require: operation.require,
      effect: operation.effect,
      emits: operation.emits,
      ...(operation.returns === undefined ? {} : { returns: operation.returns }),
    };
    if (!raw.policies[name]) errors.push(`operation ${name}: keine Policy (Fail Closed)`);
  }

  const policies: Record<string, PolicyDef> = {};
  for (const [name, policy] of Object.entries(raw.policies)) {
    if (!operations[name]) errors.push(`policy ${name}: Operation unbekannt`);
    policies[name] = { operation: name, roles: policy.roles };
  }

  const invariants: Record<string, InvariantDef> = {};
  for (const [name, invariantSource] of Object.entries(raw.invariants)) {
    const expr = attempt(`invariant ${name}`, () => parseExpr(invariantSource));
    if (!expr) continue;
    for (const ident of freeIdentifiers(expr)) if (!rootEntities.has(ident)) errors.push(`invariant ${name}: ${ident} ist keine Entität`);
    invariants[name] = { name, source: invariantSource, expr };
  }

  const scenarios: Record<string, ScenarioDef> = {};
  for (const [name, scenario] of Object.entries(raw.scenarios)) {
    if (!operations[scenario.when.operation]) errors.push(`scenario ${name}: Operation ${scenario.when.operation} unbekannt`);
    for (const [type, rows] of Object.entries(scenario.given)) {
      if (!rootEntities.has(type)) errors.push(`scenario ${name}: given ${type} ist keine Entität`);
      rows.forEach((row, index) => {
        if (typeof row.id !== 'string') errors.push(`scenario ${name}: given ${type}[${index}] ohne id`);
      });
    }
    for (const expectation of scenario.then.expect) attempt(`scenario ${name}.expect`, () => parseExpr(expectation));
    scenarios[name] = {
      name,
      given: scenario.given as Record<string, Record<string, Json>[]>,
      when: { operation: scenario.when.operation, as: scenario.when.as, input: scenario.when.input as Record<string, Json> },
      then: {
        rejected: scenario.then.rejected,
        unchanged: scenario.then.unchanged,
        expect: scenario.then.expect,
        ...(scenario.then.error === undefined ? {} : { error: scenario.then.error }),
      },
    };
  }

  for (const [name, fields] of Object.entries(raw.search)) {
    const entity = entities[name];
    if (!entity) {
      errors.push(`search ${name}: Entität unbekannt`);
      continue;
    }
    if (entity.embedded) errors.push(`search ${name}: eingebettete Entitäten sind nicht durchsuchbar`);
    for (const field of fields) {
      const def = entity.fields[field];
      if (!def) errors.push(`search ${name}.${field}: Feld unbekannt`);
      else if (def.type.kind !== 'string') errors.push(`search ${name}.${field}: nur String-Felder sind durchsuchbar`);
    }
  }

  if (errors.length > 0) throw new SpecError(`Spezifikation ${raw.application} ${raw.version} ungültig:\n- ${errors.join('\n- ')}`, errors);
  return {
    application: raw.application,
    version: raw.version,
    source,
    raw,
    entities,
    rules,
    operations,
    invariants,
    policies,
    scenarios,
    search: raw.search,
    hashes: elementHashes(raw),
  };
}

function parseInput(type: string | Record<string, string>[]): InputDef {
  if (typeof type === 'string') {
    const def = parseFieldType(type);
    if (def.type.kind === 'list') throw new SpecError('Liste von Entitäten als Eingabe nicht erlaubt, [{ feld: Typ }] verwenden');
    return { kind: 'field', def };
  }
  const fields: Record<string, FieldDef> = {};
  for (const [name, fieldType] of Object.entries(type[0]!)) {
    const def = parseFieldType(fieldType);
    if (def.type.kind === 'list') throw new SpecError(`${name}: verschachtelte Listen nicht erlaubt`);
    fields[name] = def;
  }
  return { kind: 'list', fields };
}

function elementHashes(raw: SpecSource): Record<string, string> {
  const hashes: Record<string, string> = {};
  const add = (kind: string, elements: Record<string, unknown>): void => {
    for (const [name, element] of Object.entries(elements)) hashes[`${kind}:${name}`] = hashOf(element);
  };
  add('entity', raw.entities);
  add('rule', raw.rules);
  add('operation', raw.operations);
  add('invariant', raw.invariants);
  add('policy', raw.policies);
  add('scenario', raw.scenarios);
  add('search', raw.search);
  return hashes;
}
