import { defaultEvaluatorFactories } from '../evaluators/index.ts';
import { defaultProviderFactories } from '../providers/index.ts';
import type { ChangeHint, EvaluatorFactory, InsightState, Json, LlmProvider, ProviderFactory } from '../spi/types.ts';
import { EvaluationEngine, type RunOptions, type RunSummary } from './evaluation.ts';
import { timeBucket } from './inputs.ts';
import { Invalidation } from './invalidation.ts';
import { summarize, type MetricSummary } from './metrics.ts';
import { Registry } from './registry.ts';
import { InsightStore, type DepRecord, type InsightRecord, type LogEntry, type MetricFilter, type MetricRecord } from './store.ts';

export interface EngineOptions {
  views: string[];
  storePath: string;
  dataDir: string;
  llm?: Record<string, LlmProvider>;
  defaultLlm?: string;
  clock?: () => Date;
  concurrency?: number;
  providerFactories?: Record<string, ProviderFactory>;
  evaluatorFactories?: Record<string, EvaluatorFactory>;
}

export interface InsightView {
  key: string;
  view: string;
  name: string;
  state: InsightState;
  /** Nur VALID gilt als aktuell; bei FAILED und STALE ist `result` das letzte erfolgreiche Ergebnis. */
  current: boolean;
  result: Json | null;
  text: string | null;
  rationale: string | null;
  evaluatedAt: string | null;
  error: string | null;
}

export interface ViewResult {
  view: string;
  description: string;
  insights: InsightView[];
}

export class Engine {
  readonly registry: Registry;
  readonly #store: InsightStore;
  readonly #invalidation: Invalidation;
  readonly #evaluation: EvaluationEngine;
  readonly #clock: () => Date;
  #closed = false;

  constructor(registry: Registry, store: InsightStore, clock: () => Date, concurrency: number) {
    this.registry = registry;
    this.#store = store;
    this.#clock = clock;
    this.#invalidation = new Invalidation(registry, store, clock);
    this.#evaluation = new EvaluationEngine(registry, store, this.#invalidation, clock, concurrency);
  }

  static async open(options: EngineOptions): Promise<Engine> {
    const registry = await Registry.load(options.views, {
      dataDir: options.dataDir,
      llm: options.llm ?? {},
      defaultLlm: options.defaultLlm ?? 'fake',
      providerFactories: { ...defaultProviderFactories, ...options.providerFactories },
      evaluatorFactories: { ...defaultEvaluatorFactories, ...options.evaluatorFactories },
    });
    const engine = new Engine(registry, new InsightStore(options.storePath), options.clock ?? (() => new Date()), options.concurrency ?? 4);
    engine.#reconcile();
    return engine;
  }

  refresh(options?: RunOptions): Promise<RunSummary> {
    return this.#evaluation.run(options);
  }

  recompute(view: string, name: string): Promise<RunSummary> {
    const key = this.registry.keyOf(view, name);
    return this.#evaluation.run({ keys: [key], force: [key] });
  }

  notifyChange(hint: ChangeHint): string[] {
    if (hint.eventId !== undefined && !this.#store.markHintSeen(hint.eventId, this.#clock().toISOString())) return [];
    const identity = this.#resolveSource(hint.source);
    const candidates = this.#invalidation.candidates({ identity, tables: hint.tables, ids: hint.ids?.map(String) });
    return candidates.size > 0 ? this.#invalidation.invalidate(candidates) : [];
  }

  invalidate(view: string, name: string, reason = 'explizit angefordert'): string[] {
    return this.#invalidation.invalidate(new Map([[this.registry.keyOf(view, name), reason]]));
  }

  checkTime(): string[] {
    const now = this.#clock();
    const changed = new Map<string, string>();
    for (const definition of this.registry.insights.values()) {
      const time = definition.deps.find((dep) => dep.kind === 'time');
      if (time?.kind !== 'time') continue;
      const stored = this.#store.deps(definition.key).find((dep) => dep.kind === 'time');
      const bucket = timeBucket(now, time.granularity);
      if (stored && stored.fingerprint !== bucket) changed.set(definition.key, `Zeitraum ${stored.fingerprint} → ${bucket}`);
    }
    return changed.size > 0 ? this.#invalidation.invalidate(changed) : [];
  }

  getInsight(view: string, name: string): InsightView {
    const key = this.registry.keyOf(view, name);
    const record = this.#store.get(key);
    if (!record) throw new Error(`Erkenntnis ${key} fehlt im Store`);
    return toInsightView(view, name, record);
  }

  getView(view: string): ViewResult {
    const definition = this.registry.view(view);
    return {
      view,
      description: definition.description,
      insights: definition.members.map((member) => this.getInsight(view, member.name)),
    };
  }

  dependencies(view: string, name: string): DepRecord[] {
    return this.#store.deps(this.registry.keyOf(view, name));
  }

  log(view: string, name: string): LogEntry[] {
    return this.#store.logOf(this.registry.keyOf(view, name));
  }

  metrics(filter: MetricFilter = {}): MetricSummary {
    return summarize(this.#store.metrics(filter));
  }

  metricRecords(filter: MetricFilter = {}): MetricRecord[] {
    return this.#store.metrics(filter);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#store.close();
    this.registry.close();
  }

  #reconcile(): void {
    const changed = new Map<string, string>();
    for (const definition of this.registry.insights.values()) {
      const record = this.#store.ensure(definition.key, definition.view, definition.name, definition.definitionFp);
      if (record.state === 'EVALUATING') changed.set(definition.key, 'Neustart während der Auswertung');
      else if (record.evaluatedAt !== null && record.definitionFp !== definition.definitionFp) changed.set(definition.key, 'Definition geändert');
    }
    for (const view of this.registry.views.values()) this.#store.setViewMembers(view.name, view.members);
    if (changed.size > 0) this.#invalidation.invalidate(changed);
  }

  #resolveSource(source: string): string {
    if (this.registry.providerByIdentity(source)) return source;
    const dot = source.indexOf('.');
    if (dot > 0) {
      const provider = this.registry.views.get(source.slice(0, dot))?.sources[source.slice(dot + 1)];
      if (provider) return provider.identity;
    }
    throw new Error(`Unbekannte Quelle ${source}`);
  }
}

function toInsightView(view: string, name: string, record: InsightRecord): InsightView {
  return {
    key: record.key,
    view,
    name,
    state: record.state,
    current: record.state === 'VALID',
    result: record.result,
    text: record.text,
    rationale: record.rationale,
    evaluatedAt: record.evaluatedAt,
    error: record.error,
  };
}
