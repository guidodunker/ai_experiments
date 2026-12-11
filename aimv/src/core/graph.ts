export interface GraphNode {
  key: string;
  deps: readonly string[];
}

export class CycleError extends Error {
  readonly path: string[];

  constructor(path: string[]) {
    super(`Zyklische Abhängigkeit: ${path.join(' → ')}`);
    this.path = path;
  }
}

export class InsightGraph {
  readonly #deps = new Map<string, string[]>();
  readonly #dependents = new Map<string, string[]>();
  readonly levels: string[][];

  constructor(nodes: readonly GraphNode[]) {
    for (const node of nodes) {
      this.#deps.set(node.key, [...node.deps]);
      this.#dependents.set(node.key, []);
    }
    for (const node of nodes) {
      for (const dep of node.deps) {
        const dependents = this.#dependents.get(dep);
        if (!dependents) throw new Error(`${node.key} hängt von unbekannter Erkenntnis ${dep} ab`);
        dependents.push(node.key);
      }
    }
    this.#rejectCycles();
    this.levels = this.#computeLevels();
  }

  get keys(): string[] {
    return [...this.#deps.keys()];
  }

  has(key: string): boolean {
    return this.#deps.has(key);
  }

  depsOf(key: string): string[] {
    return this.#deps.get(key) ?? [];
  }

  dependentsOf(key: string): string[] {
    return this.#dependents.get(key) ?? [];
  }

  descendants(keys: Iterable<string>): Set<string> {
    return this.#walk(keys, (key) => this.dependentsOf(key));
  }

  ancestors(keys: Iterable<string>): Set<string> {
    return this.#walk(keys, (key) => this.depsOf(key));
  }

  #walk(start: Iterable<string>, next: (key: string) => string[]): Set<string> {
    const seen = new Set<string>();
    const queue = [...start];
    for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
      for (const neighbour of next(key)) {
        if (!seen.has(neighbour)) {
          seen.add(neighbour);
          queue.push(neighbour);
        }
      }
    }
    return seen;
  }

  #rejectCycles(): void {
    const state = new Map<string, 'active' | 'done'>();
    const stack: string[] = [];
    const visit = (key: string): void => {
      state.set(key, 'active');
      stack.push(key);
      for (const dep of this.depsOf(key)) {
        const depState = state.get(dep);
        if (depState === 'active') throw new CycleError([...stack.slice(stack.indexOf(dep)), dep]);
        if (depState === undefined) visit(dep);
      }
      stack.pop();
      state.set(key, 'done');
    };
    for (const key of this.#deps.keys()) if (!state.has(key)) visit(key);
  }

  #computeLevels(): string[][] {
    const level = new Map<string, number>();
    const levelOf = (key: string): number => {
      const known = level.get(key);
      if (known !== undefined) return known;
      const value = Math.max(-1, ...this.depsOf(key).map(levelOf)) + 1;
      level.set(key, value);
      return value;
    };
    const levels: string[][] = [];
    for (const key of this.#deps.keys()) (levels[levelOf(key)] ??= []).push(key);
    return levels;
  }
}
