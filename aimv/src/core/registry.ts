import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { z } from 'zod';
import type {
  DataProvider,
  Evaluator,
  EvaluatorContext,
  EvaluatorFactory,
  Granularity,
  LlmProvider,
  ProviderFactory,
  ViewModules,
} from '../spi/types.ts';
import { fingerprint } from './fingerprint.ts';
import { InsightGraph } from './graph.ts';

const selectDepSchema = z
  .object({
    select: z
      .object({ as: z.string().optional(), source: z.string(), query: z.string(), tables: z.array(z.string()).optional() })
      .strict(),
  })
  .strict();
const insightDepSchema = z.object({ insight: z.string() }).strict();
const timeDepSchema = z.object({ time: z.object({ granularity: z.enum(['hour', 'day', 'week']) }).strict() }).strict();

const insightSchema = z
  .object({
    evaluator: z.looseObject({ type: z.string(), version: z.number().int().optional() }),
    deps: z.array(z.union([selectDepSchema, insightDepSchema, timeDepSchema])).default([]),
    cutoff: z.object({ fields: z.array(z.string()) }).optional(),
    compare: z.record(z.string(), z.unknown()).optional(),
    refresh: z.looseObject({ strategy: z.string() }).optional(),
  })
  .strict();

const useSchema = z.object({ use: z.string().regex(/^[^/]+\/[^/]+$/) }).strict();

const viewSchema = z
  .object({
    view: z.string().regex(/^[a-z][a-z0-9_-]*$/),
    version: z.number().int().default(1),
    description: z.string().default(''),
    modules: z.record(z.string(), z.string()).default({}),
    sources: z.record(z.string(), z.looseObject({ provider: z.string() })).default({}),
    insights: z.record(z.string(), z.union([useSchema, insightSchema])),
  })
  .strict();

type ViewSpec = z.infer<typeof viewSchema>;
type InsightSpec = z.infer<typeof insightSchema>;

export type ResolvedDep =
  | { kind: 'select'; name: string; source: string; provider: DataProvider; query: string; tables: string[] }
  | { kind: 'insight'; name: string; key: string }
  | { kind: 'time'; name: 'time'; granularity: Granularity };

export interface InsightDefinition {
  key: string;
  view: string;
  name: string;
  evaluatorType: string;
  evaluator: Evaluator;
  deps: ResolvedDep[];
  cutoffFields: string[] | undefined;
  compare: Record<string, unknown> | undefined;
  refresh: { strategy: string; [key: string]: unknown };
  definitionFp: string;
}

export interface ViewMember {
  name: string;
  key: string;
}

export interface ViewDefinition {
  name: string;
  file: string;
  dir: string;
  version: number;
  description: string;
  modules: ViewModules;
  sources: Record<string, DataProvider>;
  members: ViewMember[];
}

export interface RegistryOptions {
  dataDir: string;
  llm: Record<string, LlmProvider>;
  defaultLlm: string;
  providerFactories: Record<string, ProviderFactory>;
  evaluatorFactories: Record<string, EvaluatorFactory>;
}

export class Registry {
  readonly views: Map<string, ViewDefinition>;
  readonly insights: Map<string, InsightDefinition>;
  readonly graph: InsightGraph;

  constructor(views: Map<string, ViewDefinition>, insights: Map<string, InsightDefinition>, graph: InsightGraph) {
    this.views = views;
    this.insights = insights;
    this.graph = graph;
  }

  static async load(files: readonly string[], options: RegistryOptions): Promise<Registry> {
    const loaded: { spec: ViewSpec; view: ViewDefinition }[] = [];
    const views = new Map<string, ViewDefinition>();
    for (const file of files) {
      const absolute = resolve(file);
      const spec = parseView(absolute);
      if (views.has(spec.view)) throw new Error(`Sicht ${spec.view} doppelt definiert`);
      const view = await buildView(absolute, spec, options);
      views.set(spec.view, view);
      loaded.push({ spec, view });
    }

    const insights = new Map<string, InsightDefinition>();
    for (const { spec, view } of loaded) {
      for (const [name, raw] of Object.entries(spec.insights)) {
        if ('use' in raw) continue;
        const definition = buildInsight(view, name, raw, options);
        insights.set(definition.key, definition);
      }
    }
    for (const view of views.values()) {
      for (const member of view.members) {
        if (!insights.has(member.key)) throw new Error(`Sicht ${view.name}: ${member.name} verweist auf unbekannte Erkenntnis ${member.key}`);
      }
    }

    const graph = new InsightGraph(
      [...insights.values()].map((definition) => ({
        key: definition.key,
        deps: definition.deps.flatMap((dep) => (dep.kind === 'insight' ? [dep.key] : [])),
      })),
    );
    return new Registry(views, insights, graph);
  }

  view(name: string): ViewDefinition {
    const view = this.views.get(name);
    if (!view) throw new Error(`Unbekannte Sicht ${name}`);
    return view;
  }

  insight(key: string): InsightDefinition {
    const definition = this.insights.get(key);
    if (!definition) throw new Error(`Unbekannte Erkenntnis ${key}`);
    return definition;
  }

  keyOf(view: string, name: string): string {
    const member = this.view(view).members.find((candidate) => candidate.name === name);
    if (!member) throw new Error(`Sicht ${view} hat keine Erkenntnis ${name}`);
    return member.key;
  }

  providerByIdentity(identity: string): DataProvider | undefined {
    for (const view of this.views.values()) {
      for (const provider of Object.values(view.sources)) if (provider.identity === identity) return provider;
    }
    return undefined;
  }

  close(): void {
    for (const view of this.views.values()) for (const provider of Object.values(view.sources)) provider.close?.();
  }
}

function parseView(file: string): ViewSpec {
  const parsed = viewSchema.safeParse(parse(readFileSync(file, 'utf8')));
  if (!parsed.success) throw new Error(`Sichtdefinition ${file} ungültig:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

async function buildView(file: string, spec: ViewSpec, options: RegistryOptions): Promise<ViewDefinition> {
  const dir = dirname(file);
  const modules: ViewModules = {};
  for (const [name, relative] of Object.entries(spec.modules)) {
    modules[name] = (await import(pathToFileURL(resolve(dir, relative)).href)) as Record<string, unknown>;
  }
  const sources: Record<string, DataProvider> = {};
  for (const [alias, config] of Object.entries(spec.sources)) {
    const factory = options.providerFactories[config.provider];
    if (!factory) throw new Error(`Sicht ${spec.view}: unbekannter Provider ${config.provider} für Quelle ${alias}`);
    sources[alias] = factory(config, { dataDir: options.dataDir });
  }
  const members = Object.entries(spec.insights).map(([name, raw]) => ({
    name,
    key: 'use' in raw ? raw.use : `${spec.view}/${name}`,
  }));
  return { name: spec.view, file, dir, version: spec.version, description: spec.description, modules, sources, members };
}

function buildInsight(view: ViewDefinition, name: string, spec: InsightSpec, options: RegistryOptions): InsightDefinition {
  const where = `Sicht ${view.name}, Erkenntnis ${name}`;
  const deps: ResolvedDep[] = spec.deps.map((dep, index): ResolvedDep => {
    if ('select' in dep) {
      const provider = view.sources[dep.select.source];
      if (!provider) throw new Error(`${where}: unbekannte Quelle ${dep.select.source}`);
      return {
        kind: 'select',
        name: dep.select.as ?? `select${index}`,
        source: dep.select.source,
        provider,
        query: dep.select.query,
        tables: dep.select.tables ?? provider.tablesOf(dep.select.query),
      };
    }
    if ('insight' in dep) {
      const member = view.members.find((candidate) => candidate.name === dep.insight);
      if (!member) throw new Error(`${where}: hängt von unbekannter Erkenntnis ${dep.insight} ab`);
      return { kind: 'insight', name: dep.insight, key: member.key };
    }
    return { kind: 'time', name: 'time', granularity: dep.time.granularity };
  });
  const names = deps.map((dep) => dep.name);
  const duplicate = names.find((depName, index) => names.indexOf(depName) !== index);
  if (duplicate !== undefined) throw new Error(`${where}: Abhängigkeitsname ${duplicate} doppelt`);

  const context: EvaluatorContext = {
    view: view.name,
    viewDir: view.dir,
    modules: view.modules,
    sources: view.sources,
    llm: options.llm,
    defaultLlm: options.defaultLlm,
    build(evaluatorSpec) {
      const factory = options.evaluatorFactories[evaluatorSpec.type];
      if (!factory) throw new Error(`${where}: unbekannter Evaluator-Typ ${evaluatorSpec.type}`);
      try {
        return factory(evaluatorSpec, context);
      } catch (error) {
        const message = (error as Error).message;
        throw new Error(message.startsWith(where) ? message : `${where}: ${message}`);
      }
    },
  };
  const built = context.build(spec.evaluator);
  return {
    key: `${view.name}/${name}`,
    view: view.name,
    name,
    evaluatorType: spec.evaluator.type,
    evaluator: built.evaluator,
    deps,
    cutoffFields: spec.cutoff?.fields,
    compare: spec.compare,
    refresh: spec.refresh ?? { strategy: 'eager' },
    definitionFp: fingerprint({ evaluator: spec.evaluator, material: built.material, deps: spec.deps, cutoff: spec.cutoff ?? null }),
  };
}
