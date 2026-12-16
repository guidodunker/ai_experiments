import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { parse } from 'yaml';
import { explain } from './audit/audit.ts';
import type { Json } from './json.ts';
import { FakeLlm } from './planner/fake.ts';
import type { Llm } from './planner/llm.ts';
import { Runtime } from './runtime.ts';

const HELP = `akr – Adaptive KI-Runtime

  akr load <spec.yaml>
  akr seed <daten.yaml> [--app <name>]
  akr exec <operation> --as <rolle[,rolle]> [--input <json>] [--user <id>] [--app <name>]
  akr plans [--app <name>]
  akr plan <plan-id>
  akr approve <plan-id>
  akr audit [<ausführungs-id>] [--app <name>]

Umgebung: AKR_DB (Standard data/akr.db), AKR_LLM (fake), AKR_FAKE_FIXTURES (Modul mit export fixtures,
Standard usecases/order-management/fake.ts)`;

async function createLlm(): Promise<Llm> {
  const kind = process.env.AKR_LLM ?? 'fake';
  if (kind !== 'fake') throw new Error(`AKR_LLM=${kind} wird nicht unterstützt`);
  const modulePath = resolve(process.env.AKR_FAKE_FIXTURES ?? 'usecases/order-management/fake.ts');
  const module = (await import(pathToFileURL(modulePath).href)) as { fixtures: Record<string, Json> };
  return new FakeLlm().register(module.fixtures);
}

function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} fehlt`);
  return value;
}

export async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { app: { type: 'string' }, as: { type: 'string' }, input: { type: 'string' }, user: { type: 'string' } },
  });
  const [command, target] = positionals;
  if (!command || command === 'help') {
    console.log(HELP);
    return command ? 0 : 1;
  }
  const runtime = new Runtime({ dbPath: process.env.AKR_DB ?? 'data/akr.db', llm: await createLlm() });
  try {
    const app = (): string => {
      if (values.app) return values.app;
      const apps = runtime.specs.applications();
      if (apps.length === 1) return apps[0]!;
      throw new Error(apps.length === 0 ? 'Keine Anwendung geladen' : `Mehrere Anwendungen geladen, --app angeben: ${apps.join(', ')}`);
    };
    switch (command) {
      case 'load': {
        const { spec } = runtime.loadSpec(readFileSync(required(target, 'Datei'), 'utf8'));
        console.log(`${spec.application} ${spec.version} aktiv`);
        return 0;
      }
      case 'seed': {
        const data = parse(readFileSync(required(target, 'Datei'), 'utf8')) as Record<string, Record<string, Json>[]>;
        runtime.seed(app(), data);
        console.log('Daten importiert');
        return 0;
      }
      case 'exec': {
        const application = app();
        const roles = required(values.as, '--as').split(',').map((role) => role.trim()).filter((role) => role.length > 0);
        const input: unknown = JSON.parse(values.input ?? '{}');
        const result = await runtime.execute(application, required(target, 'Operation'), input, { id: values.user ?? 'cli', roles });
        console.log(JSON.stringify(result, null, 2));
        return result.status === 'SUCCESS' ? 0 : 2;
      }
      case 'plans': {
        for (const plan of runtime.plans.list(values.app)) {
          console.log([plan.id, plan.app, plan.operation, `v${plan.version}`, plan.specVersion, plan.status].join('\t'));
        }
        return 0;
      }
      case 'plan': {
        const plan = runtime.plans.get(required(target, 'Plan-ID'));
        if (!plan) throw new Error(`Plan ${target} unbekannt`);
        console.log(JSON.stringify(plan, null, 2));
        return 0;
      }
      case 'approve': {
        console.log(`${runtime.approve(required(target, 'Plan-ID')).id} freigegeben`);
        return 0;
      }
      case 'audit': {
        if (target) {
          const entry = runtime.audit.get(target);
          if (!entry) throw new Error(`Ausführung ${target} unbekannt`);
          console.log(explain(entry));
          return 0;
        }
        for (const entry of runtime.audit.list(values.app)) {
          console.log([entry.createdAt, entry.id, entry.application, entry.operation, entry.executionMode, entry.result].join('\t'));
        }
        return 0;
      }
      default:
        console.error(`Unbekannter Befehl ${command}\n\n${HELP}`);
        return 1;
    }
  } finally {
    runtime.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error((error as Error).message);
      process.exitCode = 1;
    },
  );
}
