import type { CapabilityRegistry } from '../capabilities/registry.ts';
import type { Scope, Step, StepContext } from '../capabilities/types.ts';
import { ExecutionError } from '../errors.ts';
import type { Expr } from '../expr/ast.ts';
import { evaluate } from '../expr/evaluate.ts';
import { parseExpr } from '../expr/parser.ts';
import { stepParts, type Plan } from '../ir/plan.ts';
import type { Json } from '../json.ts';
import type { EntityStore } from '../state/entities.ts';

export interface TraceEntry {
  path: string;
  step: string;
}

export interface Emitted {
  event: string;
  payload: Json;
}

class VariableScope implements Scope {
  readonly #vars = new Map<string, Json>();
  readonly #parent: VariableScope | undefined;

  constructor(parent?: VariableScope) {
    this.#parent = parent;
  }

  get(name: string): Json | undefined {
    return this.#vars.has(name) ? this.#vars.get(name) : this.#parent?.get(name);
  }

  define(name: string, value: Json): void {
    if (this.#vars.has(name)) throw new ExecutionError(`${name} ist bereits gebunden`);
    this.#vars.set(name, value);
  }

  assign(name: string, value: Json): void {
    if (this.#vars.has(name)) {
      this.#vars.set(name, value);
      return;
    }
    if (!this.#parent) throw new ExecutionError(`${name} ist nicht gebunden`);
    this.#parent.assign(name, value);
  }
}

export class Interpreter {
  readonly trace: TraceEntry[] = [];
  readonly events: Emitted[] = [];
  readonly #registry: CapabilityRegistry;
  readonly #entities: EntityStore;
  readonly #expressions = new Map<string, Expr>();

  constructor(registry: CapabilityRegistry, entities: EntityStore) {
    this.#registry = registry;
    this.#entities = entities;
  }

  run(plan: Plan, input: Record<string, Json>): Json {
    let result: Json = null;
    const runSteps = (steps: Step[], scope: VariableScope, prefix: string): void => {
      steps.forEach((step, index) => {
        const path = `${prefix}${index}`;
        const [name, rawArgs] = stepParts(step);
        const capability = this.#registry.get(name);
        if (!capability) throw new ExecutionError(`${path}: unbekannte Capability ${name}`);
        const args: unknown = capability.args.parse(rawArgs);
        this.trace.push({ path, step: name });
        const context: StepContext = {
          scope,
          entities: this.#entities,
          evaluate: (source) => evaluate(this.#parse(source), { vars: (variable) => scope.get(variable), entities: this.#entities }),
          apply: (source, argument) => {
            const lambda = this.#parse(source);
            if (lambda.kind !== 'lambda') throw new ExecutionError(`Lambda erwartet: ${source}`);
            return evaluate(lambda.body, {
              vars: (variable) => (variable === lambda.param ? argument : scope.get(variable)),
              entities: this.#entities,
            });
          },
          emit: (event, payload) => {
            this.events.push({ event, payload });
          },
          setResult: (value) => {
            result = value;
          },
          runNested: (nested, bindings) => {
            const child = new VariableScope(scope);
            for (const [key, value] of Object.entries(bindings)) child.define(key, value);
            runSteps(nested, child, `${path}.`);
          },
        };
        capability.execute(args, context);
      });
    };
    const root = new VariableScope();
    root.define('input', input);
    runSteps(plan.steps, root, '');
    return result;
  }

  #parse(source: string): Expr {
    let expr = this.#expressions.get(source);
    if (!expr) {
      expr = parseExpr(source);
      this.#expressions.set(source, expr);
    }
    return expr;
  }
}
