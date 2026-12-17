import type { Expr } from '../expr/ast.ts';
import type { Json } from '../json.ts';
import type { SpecSource } from './schema.ts';

export type FieldType =
  | { kind: 'string' }
  | { kind: 'integer' }
  | { kind: 'boolean' }
  | { kind: 'uuid' }
  | { kind: 'decimal'; scale: number }
  | { kind: 'enum'; values: string[] }
  | { kind: 'ref'; entity: string }
  | { kind: 'list'; entity: string };

export interface FieldDef {
  type: FieldType;
  optional: boolean;
}

export interface EntityDef {
  name: string;
  embedded: boolean;
  fields: Record<string, FieldDef>;
}

export interface RuleDef {
  name: string;
  appliesTo: string[];
  text: string;
}

export type InputDef = { kind: 'field'; def: FieldDef } | { kind: 'list'; fields: Record<string, FieldDef> };

export interface OperationDef {
  name: string;
  input: Record<string, InputDef>;
  require: string[];
  effect: string[];
  emits: string[];
  returns?: string;
}

export interface InvariantDef {
  name: string;
  source: string;
  expr: Expr;
}

export interface PolicyDef {
  operation: string;
  roles: string[];
}

export interface ScenarioDef {
  name: string;
  given: Record<string, Record<string, Json>[]>;
  when: { operation: string; as: string; input: Record<string, Json> };
  then: { rejected: boolean; error?: string; unchanged: boolean; expect: string[] };
}

export interface Spec {
  application: string;
  version: string;
  source: string;
  raw: SpecSource;
  entities: Record<string, EntityDef>;
  rules: Record<string, RuleDef>;
  operations: Record<string, OperationDef>;
  invariants: Record<string, InvariantDef>;
  policies: Record<string, PolicyDef>;
  scenarios: Record<string, ScenarioDef>;
  /** Entität → Felder, die die Capability search über den Trigramm-Index durchsucht. */
  search: Record<string, string[]>;
  /** Element-ID (`entity:Order`, `rule:Preisberechnung`, …) → SHA-256 der kanonischen Definition. */
  hashes: Record<string, string>;
}
