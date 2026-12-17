import type { Json } from '../json.ts';

export type BinaryOp = '+' | '-' | '*' | '/' | '==' | '!=' | '<' | '<=' | '>' | '>=' | 'and' | 'or';

export type Expr =
  | { kind: 'lit'; value: Json }
  | { kind: 'ident'; name: string }
  | { kind: 'member'; object: Expr; field: string }
  | { kind: 'index'; object: Expr; index: Expr }
  | { kind: 'call'; fn: string; args: Expr[] }
  | { kind: 'lambda'; param: string; body: Expr }
  | { kind: 'unary'; op: 'not' | '-'; operand: Expr }
  | { kind: 'binary'; op: BinaryOp; left: Expr; right: Expr }
  | { kind: 'cond'; test: Expr; then: Expr; else: Expr }
  | { kind: 'list'; items: Expr[] }
  | { kind: 'object'; entries: { key: string; value: Expr }[] };

export type CallExpr = Extract<Expr, { kind: 'call' }>;
export type BinaryExpr = Extract<Expr, { kind: 'binary' }>;

export const STRING_FUNCTIONS: ReadonlyMap<string, number> = new Map([
  ['lower', 1],
  ['upper', 1],
  ['trim', 1],
  ['length', 1],
  ['contains', 2],
  ['startsWith', 2],
  ['endsWith', 2],
]);

export const FUNCTIONS: ReadonlySet<string> = new Set(['sum', 'count', 'all', 'any', 'round', ...STRING_FUNCTIONS.keys()]);

export function children(expr: Expr): Expr[] {
  switch (expr.kind) {
    case 'lit':
    case 'ident':
      return [];
    case 'member':
      return [expr.object];
    case 'index':
      return [expr.object, expr.index];
    case 'call':
      return expr.args;
    case 'lambda':
      return [expr.body];
    case 'unary':
      return [expr.operand];
    case 'binary':
      return [expr.left, expr.right];
    case 'cond':
      return [expr.test, expr.then, expr.else];
    case 'list':
      return expr.items;
    case 'object':
      return expr.entries.map((entry) => entry.value);
  }
}

export function freeIdentifiers(expr: Expr): Set<string> {
  const free = new Set<string>();
  const visit = (node: Expr, bound: ReadonlySet<string>): void => {
    if (node.kind === 'ident') {
      if (!bound.has(node.name)) free.add(node.name);
      return;
    }
    if (node.kind === 'lambda') {
      visit(node.body, new Set([...bound, node.param]));
      return;
    }
    for (const child of children(node)) visit(child, bound);
  };
  visit(expr, new Set());
  return free;
}

export function inputFields(expr: Expr): Set<string> {
  const fields = new Set<string>();
  const visit = (node: Expr): void => {
    if (node.kind === 'member' && node.object.kind === 'ident' && node.object.name === 'input') fields.add(node.field);
    for (const child of children(node)) visit(child);
  };
  visit(expr);
  return fields;
}
