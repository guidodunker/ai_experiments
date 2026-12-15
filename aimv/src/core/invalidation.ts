import { dynamicTarget } from './inputs.ts';
import type { Registry } from './registry.ts';
import type { InsightStore } from './store.ts';

export interface ResolvedHint {
  identity: string;
  tables?: string[];
  ids?: string[];
}

export class Invalidation {
  readonly #registry: Registry;
  readonly #store: InsightStore;
  readonly #clock: () => Date;

  constructor(registry: Registry, store: InsightStore, clock: () => Date) {
    this.#registry = registry;
    this.#store = store;
    this.#clock = clock;
  }

  candidates(hint: ResolvedHint): Map<string, string> {
    const reasons = new Map<string, string>();
    const hintTables = hint.tables;
    for (const definition of this.#registry.insights.values()) {
      for (const dep of definition.deps) {
        if (dep.kind !== 'select' || dep.provider.identity !== hint.identity || reasons.has(definition.key)) continue;
        if (dep.tables.length === 0) {
          reasons.set(definition.key, `Änderung an Quelle ${dep.source} (Tabellen der Abfrage unbekannt)`);
          continue;
        }
        const hit = hintTables ? dep.tables.filter((table) => hintTables.includes(table)) : dep.tables;
        if (hit.length > 0) reasons.set(definition.key, `Änderung an ${hit.join(', ')}`);
      }
    }
    for (const match of this.#dynamicMatches(hint)) {
      if (!reasons.has(match.key)) reasons.set(match.key, `dynamische Abhängigkeit ${match.target.split('|').slice(1).join(':')} geändert`);
    }
    return reasons;
  }

  /** Markiert die Erkenntnisse und alle transitiven Nachfolger als STALE. */
  invalidate(reasons: ReadonlyMap<string, string>): string[] {
    const marked = new Map(reasons);
    const origin = [...reasons.keys()].join(', ');
    for (const key of this.#registry.graph.descendants(reasons.keys())) {
      if (!marked.has(key)) marked.set(key, `Vorgänger nicht aktuell (${origin})`);
    }
    for (const [key, reason] of marked) this.#mark(key, reason);
    return [...marked.keys()];
  }

  markDependents(key: string): void {
    for (const dependent of this.#registry.graph.dependentsOf(key)) {
      if (this.#store.get(dependent)?.state === 'VALID') this.#mark(dependent, `Vorgänger ${key} geändert`);
    }
  }

  #dynamicMatches(hint: ResolvedHint): { key: string; target: string }[] {
    if (!hint.tables) return this.#store.keysByDynamicTarget(`${hint.identity}|`, 'prefix');
    return hint.tables.flatMap((table) =>
      hint.ids
        ? hint.ids.flatMap((id) => this.#store.keysByDynamicTarget(dynamicTarget(hint.identity, table, id), 'exact'))
        : this.#store.keysByDynamicTarget(`${hint.identity}|${table}|`, 'prefix'),
    );
  }

  // FAILED bleibt sichtbar, bis eine Auswertung gelingt; eine Auswertung steht ohnehin an.
  #mark(key: string, reason: string): void {
    if (this.#store.get(key)?.state !== 'FAILED') this.#store.setState(key, 'STALE');
    this.#store.log(key, 'invalidated', reason, this.#clock().toISOString());
  }
}
