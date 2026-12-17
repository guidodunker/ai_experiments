import type { z } from 'zod';
import type { Json } from '../json.ts';
import type { OperationDef, Spec } from '../spec/types.ts';
import type { EntityStore } from '../state/entities.ts';

export type Step = Record<string, unknown>;

export interface StepInfo {
  expressions: string[];
  binds?: string | undefined;
  assigns?: string;
  reads: string[];
  writes: string[];
  /** Entitäten, die der Schritt über den Suchindex liest; der Plan hängt dann auch von ihren Suchfeldern ab. */
  searches?: string[];
  nested?: { steps: Step[]; binds: string };
}

export interface Scope {
  get(name: string): Json | undefined;
  define(name: string, value: Json): void;
  assign(name: string, value: Json): void;
}

export interface StepContext {
  scope: Scope;
  entities: EntityStore;
  evaluate(source: string): Json;
  apply(lambdaSource: string, argument: Json): Json;
  emit(event: string, payload: Json): void;
  setResult(value: Json): void;
  runNested(steps: Step[], bindings: Record<string, Json>): void;
}

export interface Capability<A> {
  readonly name: string;
  readonly version: number;
  readonly description: string;
  readonly example: Json;
  readonly sideEffects: boolean;
  readonly args: z.ZodType<A>;
  analyze(args: A): StepInfo;
  check?(args: A, spec: Spec, operation: OperationDef): string[];
  execute(args: A, context: StepContext): void;
}

// Each capability has its own argument type; the registry only ever calls a capability
// with arguments that passed that capability's own schema.
export type AnyCapability = Capability<any>;
