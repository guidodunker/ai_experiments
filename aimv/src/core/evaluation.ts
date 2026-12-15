import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { EvaluationError, type EvalOutput, type Usage } from '../spi/types.ts';
import { mapLimit } from './concurrency.ts';
import { fingerprint, pick } from './fingerprint.ts';
import { changedTargets, collectInputs, dynamicTarget, rowFingerprint, sameFingerprints } from './inputs.ts';
import type { Invalidation } from './invalidation.ts';
import { summarize, type MetricSummary } from './metrics.ts';
import type { InsightDefinition, Registry } from './registry.ts';
import type { DepRecord, InsightRecord, InsightStore, Outcome, RunKind } from './store.ts';

export interface RunOptions {
  /** Alle Erkenntnisse ohne Fingerprint-Vergleich neu berechnen. */
  full?: boolean;
  /** Nur diese Erkenntnisse und ihre nicht aktuellen Vorgänger. */
  keys?: string[];
  /** Diese Erkenntnisse ohne Fingerprint-Vergleich neu berechnen. */
  force?: string[];
}

export interface RunSummary extends MetricSummary {
  runId: string;
  runKind: RunKind;
  outcomes: Record<string, Outcome>;
}

// Verworfene Ergebnisse werden in weiteren Runden neu berechnet; die Grenze verhindert Endlosschleifen bei Dauerlast.
const MAX_ROUNDS = 3;

export class EvaluationEngine {
  readonly #registry: Registry;
  readonly #store: InsightStore;
  readonly #invalidation: Invalidation;
  readonly #clock: () => Date;
  readonly #concurrency: number;
  readonly #inflight = new Map<string, Promise<Outcome>>();

  constructor(registry: Registry, store: InsightStore, invalidation: Invalidation, clock: () => Date, concurrency: number) {
    this.#registry = registry;
    this.#store = store;
    this.#invalidation = invalidation;
    this.#clock = clock;
    this.#concurrency = concurrency;
  }

  async run(options: RunOptions = {}): Promise<RunSummary> {
    const runId = randomUUID();
    const runKind: RunKind = options.full ? 'full' : 'incremental';
    const graph = this.#registry.graph;
    const scope = options.keys ? new Set([...options.keys, ...graph.ancestors(options.keys)]) : new Set(graph.keys);
    const forced = new Set(options.full ? scope : (options.force ?? []));
    const outcomes: Record<string, Outcome> = {};
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const discarded: string[] = [];
      for (const level of graph.levels) {
        const todo = level.filter((key) => scope.has(key) && (forced.has(key) || this.#needsWork(key)));
        await mapLimit(todo, this.#concurrency, async (key) => {
          const outcome = await this.#evaluateOnce(key, runId, runKind, forced.has(key));
          outcomes[key] = outcome;
          if (outcome === 'discarded') discarded.push(key);
          else forced.delete(key);
        });
      }
      if (discarded.length === 0) break;
    }
    return { runId, runKind, outcomes, ...summarize(this.#store.metrics({ runId })) };
  }

  #needsWork(key: string): boolean {
    const record = this.#store.get(key);
    return !record || record.state !== 'VALID';
  }

  #evaluateOnce(key: string, runId: string, runKind: RunKind, force: boolean): Promise<Outcome> {
    const running = this.#inflight.get(key);
    if (running) return running;
    const promise = this.#evaluate(key, runId, runKind, force).finally(() => this.#inflight.delete(key));
    this.#inflight.set(key, promise);
    return promise;
  }

  async #evaluate(key: string, runId: string, runKind: RunKind, force: boolean): Promise<Outcome> {
    const definition = this.#registry.insight(key);
    const started = performance.now();
    const finish = (outcome: Outcome, reason: string, usage: readonly Usage[] = []): Outcome => {
      const at = this.#clock().toISOString();
      this.#store.log(key, outcome, reason, at);
      this.#store.addMetric({
        at,
        runId,
        runKind,
        view: definition.view,
        insightKey: key,
        outcome,
        reason,
        llmCalls: usage.length,
        tokensIn: total(usage, 'tokensIn'),
        tokensOut: total(usage, 'tokensOut'),
        costUsd: total(usage, 'costUsd'),
        durationMs: performance.now() - started,
        provider: usage[0]?.provider ?? null,
        model: usage[0]?.model ?? null,
      });
      return outcome;
    };

    const blocker = definition.deps.find((dep) => dep.kind === 'insight' && this.#store.get(dep.key)?.state !== 'VALID');
    if (blocker?.kind === 'insight') return finish('blocked', `Vorgänger ${blocker.key} ist nicht aktuell`);

    const record = this.#store.get(key);
    if (!record) throw new Error(`Erkenntnis ${key} fehlt im Store`);
    const before = collectInputs(definition, this.#store, this.#clock());
    const reason = this.#reasonToEvaluate(definition, record, before.fps, force);
    if (reason === undefined) {
      this.#store.setState(key, 'VALID');
      return finish('skipped', 'Eingaben unverändert');
    }

    this.#store.setState(key, 'EVALUATING');
    let output: EvalOutput;
    try {
      output = await definition.evaluator.evaluate(before.input);
    } catch (error) {
      this.#store.fail(key, message(error));
      return finish('failed', `${reason}; Fehler: ${message(error)}`, error instanceof EvaluationError ? error.usage : []);
    }
    const usage = output.usage ?? [];

    // Ab hier synchron bis zum Schreiben: Kein anderer Lauf kann zwischen Prüfung und Veröffentlichung Eingaben ändern.
    const after = collectInputs(definition, this.#store, this.#clock());
    if (!sameFingerprints(before.fps, after.fps)) {
      this.#store.setState(key, 'STALE');
      return finish('discarded', `Eingaben während der Auswertung geändert: ${changedTargets(before.fps, after.fps).join(', ')}`, usage);
    }
    const cutoffHash = fingerprint(pick(output.result, definition.cutoffFields));
    this.#store.publish(
      key,
      {
        definitionFp: definition.definitionFp,
        result: output.result,
        text: output.text ?? null,
        rationale: output.rationale ?? null,
        cutoffHash,
        labels: [],
        evaluatedAt: before.input.now.toISOString(),
      },
      [...before.fps, ...this.#dynamicDeps(definition, output)],
    );
    if (cutoffHash === record.cutoffHash) return finish('cutoff', `${reason}; relevantes Ergebnis unverändert`, usage);
    this.#invalidation.markDependents(key);
    return finish('evaluated', reason, usage);
  }

  #reasonToEvaluate(definition: InsightDefinition, record: InsightRecord, current: readonly DepRecord[], force: boolean): string | undefined {
    if (force) return 'Neuberechnung angefordert';
    if (record.evaluatedAt === null) return 'erste Auswertung';
    if (record.definitionFp !== definition.definitionFp) return 'Definition geändert';
    const stored = this.#store.deps(record.key);
    const changed = changedTargets(stored.filter((dep) => dep.kind !== 'dynamic'), current);
    const dynamicChanged = stored
      .filter((dep) => dep.kind === 'dynamic' && this.#currentDynamicFingerprint(dep.target) !== dep.fingerprint)
      .map((dep) => `dynamisch ${dep.target.split('|').slice(1).join(':')}`);
    const all = [...changed, ...dynamicChanged];
    return all.length > 0 ? `Eingaben geändert: ${all.join(', ')}` : undefined;
  }

  #currentDynamicFingerprint(target: string): string {
    const [identity, table, id] = target.split('|');
    if (identity === undefined || table === undefined || id === undefined) return 'missing';
    const provider = this.#registry.providerByIdentity(identity);
    if (!provider) return 'missing';
    try {
      return rowFingerprint(provider.rowById(table, id));
    } catch {
      return 'missing';
    }
  }

  // Dynamische Abhängigkeiten ergänzen die statischen nur; Referenzen auf unbekannte Quellen oder Tabellen werden ignoriert.
  #dynamicDeps(definition: InsightDefinition, output: EvalOutput): DepRecord[] {
    const sources = this.#registry.view(definition.view).sources;
    const deps = new Map<string, DepRecord>();
    for (const ref of output.refs ?? []) {
      const provider = sources[ref.source];
      if (!provider) continue;
      try {
        const target = dynamicTarget(provider.identity, ref.table, ref.id);
        deps.set(target, { kind: 'dynamic', target, fingerprint: rowFingerprint(provider.rowById(ref.table, ref.id)) });
      } catch {
        continue;
      }
    }
    return [...deps.values()];
  }
}

function total(usage: readonly Usage[], field: 'tokensIn' | 'tokensOut' | 'costUsd'): number {
  return usage.reduce((sum, entry) => sum + entry[field], 0);
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
