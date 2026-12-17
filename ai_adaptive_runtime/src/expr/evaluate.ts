import { ExprError } from '../errors.ts';
import { canonical, isRecord, type Json } from '../json.ts';
import { STRING_FUNCTIONS, type BinaryExpr, type CallExpr, type Expr } from './ast.ts';

export interface EntityReader {
  isEntity(name: string): boolean;
  all(type: string): Json[];
  get(type: string, id: string): Json | null;
}

export interface Env {
  vars(name: string): Json | undefined;
  entities: EntityReader;
}

// Decimal values are rounded on write, computed values are not; a tolerance keeps
// invariants like "total == sum(...)" stable against binary floating point.
const EPSILON = 1e-9;

export function evaluate(expr: Expr, env: Env): Json {
  switch (expr.kind) {
    case 'lit':
      return expr.value;
    case 'ident': {
      const value = env.vars(expr.name);
      if (value !== undefined) return value;
      if (env.entities.isEntity(expr.name)) return env.entities.all(expr.name);
      throw new ExprError(`Unbekannter Name ${expr.name}`);
    }
    case 'member': {
      const object = evaluate(expr.object, env);
      if (!isRecord(object)) throw new ExprError(`Feldzugriff .${expr.field} auf ${describe(object)}`);
      return object[expr.field] ?? null;
    }
    case 'index': {
      if (expr.object.kind === 'ident' && env.vars(expr.object.name) === undefined && env.entities.isEntity(expr.object.name)) {
        const id = evaluate(expr.index, env);
        if (typeof id !== 'string') throw new ExprError(`${expr.object.name}[…]: ID muss eine Zeichenkette sein`);
        return env.entities.get(expr.object.name, id);
      }
      const list = evaluate(expr.object, env);
      const index = evaluate(expr.index, env);
      if (!Array.isArray(list) || typeof index !== 'number' || !Number.isInteger(index)) {
        throw new ExprError('Indexzugriff nur mit ganzer Zahl auf eine Liste');
      }
      return list[index] ?? null;
    }
    case 'call':
      return call(expr, env);
    case 'lambda':
      throw new ExprError('Lambda nur als Argument von sum, count, all, any');
    case 'unary': {
      const operand = evaluate(expr.operand, env);
      return expr.op === 'not' ? !asBoolean(operand, 'not') : -asNumber(operand, '-');
    }
    case 'binary':
      return binary(expr, env);
    case 'cond':
      return asBoolean(evaluate(expr.test, env), 'if') ? evaluate(expr.then, env) : evaluate(expr.else, env);
    case 'list':
      return expr.items.map((item) => evaluate(item, env));
    case 'object': {
      const result: { [key: string]: Json } = {};
      for (const entry of expr.entries) result[entry.key] = evaluate(entry.value, env);
      return result;
    }
  }
}

export function equals(a: Json, b: Json): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < EPSILON;
  return canonical(a) === canonical(b);
}

export function roundTo(value: number, scale: number): number {
  const factor = 10 ** scale;
  return Math.round(Number((value * factor).toPrecision(15))) / factor;
}

function binary(expr: BinaryExpr, env: Env): Json {
  if (expr.op === 'and') return asBoolean(evaluate(expr.left, env), 'and') && asBoolean(evaluate(expr.right, env), 'and');
  if (expr.op === 'or') return asBoolean(evaluate(expr.left, env), 'or') || asBoolean(evaluate(expr.right, env), 'or');
  const left = evaluate(expr.left, env);
  const right = evaluate(expr.right, env);
  switch (expr.op) {
    case '==':
      return equals(left, right);
    case '!=':
      return !equals(left, right);
    case '<':
      return compare(left, right, '<') < 0;
    case '<=':
      return compare(left, right, '<=') <= 0;
    case '>':
      return compare(left, right, '>') > 0;
    case '>=':
      return compare(left, right, '>=') >= 0;
    case '+':
      if (typeof left === 'string' && typeof right === 'string') return left + right;
      return asNumber(left, '+') + asNumber(right, '+');
    case '-':
      return asNumber(left, '-') - asNumber(right, '-');
    case '*':
      return asNumber(left, '*') * asNumber(right, '*');
    case '/': {
      const divisor = asNumber(right, '/');
      if (divisor === 0) throw new ExprError('Division durch 0');
      return asNumber(left, '/') / divisor;
    }
  }
}

function compare(a: Json, b: Json, op: string): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
  throw new ExprError(`Vergleich ${op} nur zwischen Zahlen oder Zeichenketten`);
}

function call(expr: CallExpr, env: Env): Json {
  if (expr.fn === 'round') {
    const [value, scale] = expr.args;
    if (!value || !scale || expr.args.length !== 2) throw new ExprError('round erwartet zwei Argumente');
    const digits = asNumber(evaluate(scale, env), 'round');
    if (!Number.isInteger(digits) || digits < 0) throw new ExprError('round: Stellen müssen eine ganze Zahl ≥ 0 sein');
    return roundTo(asNumber(evaluate(value, env), 'round'), digits);
  }
  const arity = STRING_FUNCTIONS.get(expr.fn);
  if (arity !== undefined) return stringCall(expr, arity, env);
  const [listExpr, lambda] = expr.args;
  if (!listExpr || expr.args.length > 2) throw new ExprError(`${expr.fn} erwartet eine Liste und ein Lambda`);
  const list = evaluate(listExpr, env);
  if (!Array.isArray(list)) throw new ExprError(`${expr.fn} erwartet eine Liste, erhalten ${describe(list)}`);
  if (expr.fn === 'count' && !lambda) return list.length;
  if (!lambda || lambda.kind !== 'lambda') throw new ExprError(`${expr.fn} erwartet als zweites Argument ein Lambda x => ...`);
  const apply = (item: Json): Json =>
    evaluate(lambda.body, { entities: env.entities, vars: (name) => (name === lambda.param ? item : env.vars(name)) });
  switch (expr.fn) {
    case 'sum':
      return list.reduce((total: number, item) => total + asNumber(apply(item), 'sum'), 0);
    case 'count':
      return list.filter((item) => asBoolean(apply(item), 'count')).length;
    case 'all':
      return list.every((item) => asBoolean(apply(item), 'all'));
    case 'any':
      return list.some((item) => asBoolean(apply(item), 'any'));
  }
  throw new ExprError(`Unbekannte Funktion ${expr.fn}`);
}

function stringCall(expr: CallExpr, arity: number, env: Env): Json {
  if (expr.args.length !== arity) throw new ExprError(`${expr.fn} erwartet ${arity} Argument${arity === 1 ? '' : 'e'}`);
  const [text, part] = expr.args.map((arg) => asString(evaluate(arg, env), expr.fn)) as [string, string];
  switch (expr.fn) {
    case 'lower':
      return text.toLowerCase();
    case 'upper':
      return text.toUpperCase();
    case 'trim':
      return text.trim();
    case 'length':
      return text.length;
    case 'contains':
      return text.includes(part);
    case 'startsWith':
      return text.startsWith(part);
    case 'endsWith':
      return text.endsWith(part);
  }
  throw new ExprError(`Unbekannte Funktion ${expr.fn}`);
}

function asString(value: Json, context: string): string {
  if (typeof value !== 'string') throw new ExprError(`${context}: Zeichenkette erwartet, erhalten ${describe(value)}`);
  return value;
}

function asNumber(value: Json, context: string): number {
  if (typeof value !== 'number') throw new ExprError(`${context}: Zahl erwartet, erhalten ${describe(value)}`);
  return value;
}

function asBoolean(value: Json, context: string): boolean {
  if (typeof value !== 'boolean') throw new ExprError(`${context}: Wahrheitswert erwartet, erhalten ${describe(value)}`);
  return value;
}

function describe(value: Json): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'Liste';
  if (typeof value === 'object') return 'Objekt';
  return `${typeof value} ${JSON.stringify(value)}`;
}
