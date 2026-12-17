import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ExecutionError, Rejection } from '../errors.ts';
import { parseExpr } from '../expr/parser.ts';
import type { Json } from '../json.ts';
import type { Spec } from '../spec/types.ts';
import type { AnyCapability, Capability, Step } from './types.ts';

const VariableName = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]*$/, 'Variablenname in camelCase erwartet')
  .refine((name) => name !== 'input' && name !== 'result', 'input und result sind reserviert');
const EntityName = z.string().regex(/^[A-Z][A-Za-z0-9]*$/, 'Entitätsname in PascalCase erwartet');
const Source = z.string().min(1);
const Assignments = z.record(z.string(), Source);
const Steps = z.array(z.record(z.string(), z.unknown())).min(1);

function rootEntity(spec: Spec, name: string): string[] {
  const entity = spec.entities[name];
  if (!entity) return [`Entität ${name} unbekannt`];
  return entity.embedded ? [`${name} ist eingebettet und nur über die Besitzer-Entität erreichbar`] : [];
}

function knownFields(spec: Spec, name: string, fields: string[]): string[] {
  const entity = spec.entities[name];
  if (!entity) return [];
  return fields.filter((field) => !(field in entity.fields)).map((field) => `${name}.${field} ist kein Feld`);
}

function asId(value: Json, capability: string): string {
  if (typeof value !== 'string') throw new ExecutionError(`${capability}: ID muss eine Zeichenkette sein`);
  return value;
}

function evaluateAll(assignments: Record<string, string>, evaluate: (source: string) => Json): Record<string, Json> {
  const result: Record<string, Json> = {};
  for (const [key, source] of Object.entries(assignments)) result[key] = evaluate(source);
  return result;
}

const load: Capability<{ entity: string; id: string; as: string }> = {
  name: 'load',
  version: 1,
  sideEffects: false,
  description: 'Liest eine Entität per ID und bindet sie unter "as"; fehlt sie, wird null gebunden.',
  example: { load: { entity: 'Item', id: 'input.itemId', as: 'item' } },
  args: z.strictObject({ entity: EntityName, id: Source, as: VariableName }),
  analyze: (a) => ({ expressions: [a.id], binds: a.as, reads: [a.entity], writes: [] }),
  check: (a, spec) => rootEntity(spec, a.entity),
  execute: (a, ctx) => ctx.scope.define(a.as, ctx.entities.get(a.entity, asId(ctx.evaluate(a.id), 'load'))),
};

const query: Capability<{ entity: string; where: string; as: string }> = {
  name: 'query',
  version: 1,
  sideEffects: false,
  description: 'Bindet unter "as" die Liste aller Entitäten, für die das Lambda "where" true liefert.',
  example: { query: { entity: 'Item', where: 'i => i.owner == input.accountId', as: 'items' } },
  args: z.strictObject({ entity: EntityName, where: Source, as: VariableName }),
  analyze: (a) => ({ expressions: [a.where], binds: a.as, reads: [a.entity], writes: [] }),
  check: (a, spec) => {
    const errors = rootEntity(spec, a.entity);
    try {
      if (parseExpr(a.where).kind !== 'lambda') errors.push('where muss ein Lambda x => ... sein');
    } catch {
      // Syntax errors are reported by the generic expression check.
    }
    return errors;
  },
  execute: (a, ctx) => {
    const matches = ctx.entities.all(a.entity).filter((item) => {
      const keep = ctx.apply(a.where, item);
      if (typeof keep !== 'boolean') throw new ExecutionError('query: where liefert keinen Wahrheitswert');
      return keep;
    });
    ctx.scope.define(a.as, matches);
  },
};

const search: Capability<{ entity: string; term: string; as: string }> = {
  name: 'search',
  version: 1,
  sideEffects: false,
  description:
    'Bindet unter "as" die Liste aller Entitäten, deren durchsuchbare Felder (Abschnitt search der Spezifikation) den Text "term" enthalten, ohne Beachtung von Groß- und Kleinschreibung, sortiert nach id. Nutzt einen Index; für Textsuche statt query mit contains verwenden.',
  example: { search: { entity: 'Item', term: 'input.term', as: 'hits' } },
  args: z.strictObject({ entity: EntityName, term: Source, as: VariableName }),
  analyze: (a) => ({ expressions: [a.term], binds: a.as, reads: [a.entity], writes: [], searches: [a.entity] }),
  check: (a, spec) => {
    const errors = rootEntity(spec, a.entity);
    if (errors.length === 0 && !spec.search[a.entity]) errors.push(`${a.entity} hat keine durchsuchbaren Felder (Abschnitt search)`);
    return errors;
  },
  execute: (a, ctx) => {
    const term = ctx.evaluate(a.term);
    if (typeof term !== 'string') throw new ExecutionError('search: term muss eine Zeichenkette sein');
    ctx.scope.define(a.as, ctx.entities.search(a.entity, term));
  },
};

const letStep: Capability<{ name: string; expr: string }> = {
  name: 'let',
  version: 1,
  sideEffects: false,
  description: 'Bindet einen neuen Namen an den Wert des Ausdrucks.',
  example: { let: { name: 'lines', expr: '[]' } },
  args: z.strictObject({ name: VariableName, expr: Source }),
  analyze: (a) => ({ expressions: [a.expr], binds: a.name, reads: [], writes: [] }),
  execute: (a, ctx) => ctx.scope.define(a.name, ctx.evaluate(a.expr)),
};

const setStep: Capability<{ name: string; expr: string }> = {
  name: 'set',
  version: 1,
  sideEffects: false,
  description: 'Überschreibt einen bereits gebundenen Namen mit dem Wert des Ausdrucks.',
  example: { set: { name: 'total', expr: 'total + line.quantity' } },
  args: z.strictObject({ name: VariableName, expr: Source }),
  analyze: (a) => ({ expressions: [a.expr], assigns: a.name, reads: [], writes: [] }),
  execute: (a, ctx) => ctx.scope.assign(a.name, ctx.evaluate(a.expr)),
};

const append: Capability<{ name: string; expr: string }> = {
  name: 'append',
  version: 1,
  sideEffects: false,
  description: 'Hängt den Wert des Ausdrucks an die gebundene Liste "name" an.',
  example: { append: { name: 'lines', expr: '{ itemId: item.id, quantity: line.quantity }' } },
  args: z.strictObject({ name: VariableName, expr: Source }),
  analyze: (a) => ({ expressions: [a.expr], assigns: a.name, reads: [], writes: [] }),
  execute: (a, ctx) => {
    const list = ctx.scope.get(a.name);
    if (!Array.isArray(list)) throw new ExecutionError(`append: ${a.name} ist keine Liste`);
    ctx.scope.assign(a.name, [...list, ctx.evaluate(a.expr)]);
  },
};

const assertStep: Capability<{ cond: string; error: string }> = {
  name: 'assert',
  version: 1,
  sideEffects: false,
  description: 'Prüft eine Bedingung; ist sie false, wird die Operation mit dem Fehlercode abgelehnt und alle Änderungen werden zurückgerollt.',
  example: { assert: { cond: 'item != null', error: 'ITEM_NOT_FOUND' } },
  args: z.strictObject({
    cond: Source,
    error: z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'Fehlercode in GROSSBUCHSTABEN_MIT_UNTERSTRICH erwartet'),
  }),
  analyze: (a) => ({ expressions: [a.cond], reads: [], writes: [] }),
  execute: (a, ctx) => {
    const holds = ctx.evaluate(a.cond);
    if (holds === false) throw new Rejection(a.error);
    if (holds !== true) throw new ExecutionError(`assert ${a.error}: Bedingung liefert keinen Wahrheitswert`);
  },
};

const foreach: Capability<{ in: string; as: string; steps: Step[] }> = {
  name: 'foreach',
  version: 1,
  sideEffects: false,
  description: 'Führt "steps" für jedes Element der Liste "in" aus; das Element ist unter "as" gebunden, Namen aus "steps" gelten nur im jeweiligen Durchlauf.',
  example: { foreach: { in: 'input.lines', as: 'line', steps: [{ assert: { cond: 'line.quantity > 0', error: 'QUANTITY_NOT_POSITIVE' } }] } },
  args: z.strictObject({ in: Source, as: VariableName, steps: Steps }),
  analyze: (a) => ({ expressions: [a.in], reads: [], writes: [], nested: { steps: a.steps, binds: a.as } }),
  execute: (a, ctx) => {
    const list = ctx.evaluate(a.in);
    if (!Array.isArray(list)) throw new ExecutionError('foreach: "in" ist keine Liste');
    for (const item of list) ctx.runNested(a.steps, { [a.as]: item });
  },
};

const create: Capability<{ entity: string; values: Record<string, string>; as?: string | undefined }> = {
  name: 'create',
  version: 1,
  sideEffects: true,
  description: 'Legt eine Entität mit den Feldwerten aus "values" an (Feld → Ausdruck); die ID erzeugt die Runtime. Mit "as" wird die neue Entität gebunden.',
  example: { create: { entity: 'Item', values: { name: 'input.name', status: "'NEW'" }, as: 'item' } },
  args: z.strictObject({ entity: EntityName, values: Assignments, as: VariableName.optional() }),
  analyze: (a) => ({ expressions: Object.values(a.values), binds: a.as, reads: [], writes: [a.entity] }),
  check: (a, spec) => {
    const errors = [...rootEntity(spec, a.entity), ...knownFields(spec, a.entity, Object.keys(a.values))];
    const entity = spec.entities[a.entity];
    if (entity) {
      for (const [field, def] of Object.entries(entity.fields)) {
        if (!def.optional && !(field in a.values)) errors.push(`${a.entity}.${field} fehlt`);
      }
    }
    return errors;
  },
  execute: (a, ctx) => {
    const created = ctx.entities.create(a.entity, randomUUID(), evaluateAll(a.values, ctx.evaluate));
    if (a.as) ctx.scope.define(a.as, created);
  },
};

const update: Capability<{ entity: string; id: string; set: Record<string, string> }> = {
  name: 'update',
  version: 1,
  sideEffects: true,
  description: 'Ändert die Felder aus "set" (Feld → Ausdruck) der Entität mit der ID "id".',
  example: { update: { entity: 'Item', id: 'item.id', set: { stock: 'item.stock - line.quantity' } } },
  args: z.strictObject({ entity: EntityName, id: Source, set: Assignments }),
  analyze: (a) => ({ expressions: [a.id, ...Object.values(a.set)], reads: [a.entity], writes: [a.entity] }),
  check: (a, spec) => [
    ...rootEntity(spec, a.entity),
    ...knownFields(spec, a.entity, Object.keys(a.set)),
    ...(Object.keys(a.set).length === 0 ? ['set ist leer'] : []),
  ],
  execute: (a, ctx) => {
    ctx.entities.update(a.entity, asId(ctx.evaluate(a.id), 'update'), evaluateAll(a.set, ctx.evaluate));
  },
};

const emit: Capability<{ event: string; payload: Record<string, string> }> = {
  name: 'emit',
  version: 1,
  sideEffects: true,
  description: 'Schreibt ein Ereignis aus "emits" der Operation mit dem Payload (Feld → Ausdruck) in die Outbox.',
  example: { emit: { event: 'ItemReserved', payload: { itemId: 'item.id' } } },
  args: z.strictObject({ event: EntityName, payload: Assignments.default({}) }),
  analyze: (a) => ({ expressions: Object.values(a.payload), reads: [], writes: [] }),
  check: (a, _spec, operation) =>
    operation.emits.includes(a.event) ? [] : [`Ereignis ${a.event} steht nicht in emits von ${operation.name}`],
  execute: (a, ctx) => ctx.emit(a.event, evaluateAll(a.payload, ctx.evaluate)),
};

const returnStep: Capability<{ expr: string }> = {
  name: 'return',
  version: 1,
  sideEffects: false,
  description: 'Setzt das Ergebnis der Operation.',
  example: { return: { expr: '{ itemId: item.id }' } },
  args: z.strictObject({ expr: Source }),
  analyze: (a) => ({ expressions: [a.expr], reads: [], writes: [] }),
  execute: (a, ctx) => ctx.setResult(ctx.evaluate(a.expr)),
};

export const BUILTIN: AnyCapability[] = [load, query, search, letStep, setStep, append, assertStep, foreach, create, update, emit, returnStep];
