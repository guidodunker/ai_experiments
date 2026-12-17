import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { parse } from 'yaml';
import { z } from 'zod';
import { explain } from './audit/audit.ts';
import type { Json } from './json.ts';
import { llmFromEnv } from './planner/select.ts';
import { Runtime } from './runtime.ts';

const HELP = `akr – Adaptive KI-Runtime

  akr load <spec.yaml> [--replan]
  akr seed <daten.yaml> [--app <name>]
  akr exec <operation> --as <rolle[,rolle]> [--input <json>] [--user <id>] [--app <name>] [--dry-run]
  akr plans [--app <name>]
  akr plan <plan-id>
  akr approve <plan-id>
  akr invalidate <plan-id>
  akr issues [--app <name>] [--all]
  akr audit [<ausführungs-id>] [--app <name>]
  akr stats [--app <name>]

Umgebung, auch aus .env: AKR_DB (Standard data/akr.db), AKR_LLM (fake, openrouter oder claude-code, Standard fake),
OPENROUTER_API_KEY, AKR_MODEL, AKR_CLAUDE_BIN, AKR_FAKE_FIXTURES (Modul mit export fixtures), AKR_COST_LIMITS (JSON, USD je Anwendung)`;

const CostLimitsSchema = z.record(z.string(), z.number().nonnegative());

function costLimits(raw: string | undefined): Record<string, number> {
  if (!raw?.trim()) return {};
  const parsed = CostLimitsSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) throw new Error(`AKR_COST_LIMITS ungültig, erwartet z. B. {"MeineAnwendung": 0.5}:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} fehlt`);
  return value;
}

export async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      app: { type: 'string' },
      as: { type: 'string' },
      input: { type: 'string' },
      user: { type: 'string' },
      'dry-run': { type: 'boolean' },
      replan: { type: 'boolean' },
      all: { type: 'boolean' },
    },
  });
  const [command, target] = positionals;
  if (!command || command === 'help') {
    console.log(HELP);
    return command ? 0 : 1;
  }
  if (existsSync('.env')) process.loadEnvFile('.env');
  const runtime = new Runtime({
    dbPath: process.env.AKR_DB ?? 'data/akr.db',
    llm: await llmFromEnv(process.env),
    costLimits: costLimits(process.env.AKR_COST_LIMITS),
  });
  try {
    const app = (): string => {
      if (values.app) return values.app;
      const apps = runtime.specs.applications();
      if (apps.length === 1) return apps[0]!;
      throw new Error(apps.length === 0 ? 'Keine Anwendung geladen' : `Mehrere Anwendungen geladen, --app angeben: ${apps.join(', ')}`);
    };
    switch (command) {
      case 'load': {
        const report = runtime.loadSpec(readFileSync(required(target, 'Datei'), 'utf8'));
        console.log(`${report.spec.application} ${report.spec.version} aktiv`);
        for (const plan of report.plans) {
          const outcome = plan.action === 'CARRY' ? `übernommen als ${plan.newPlanId} (${plan.status})` : 'invalidiert';
          console.log([plan.operation, plan.planId, outcome, plan.reason].join('\t'));
        }
        for (const issue of report.closedIssues) console.log(`Issue ${issue} geschlossen`);
        if (values.replan) {
          const operations = report.plans.filter((plan) => plan.action === 'INVALIDATE').map((plan) => plan.operation);
          for (const { operation, result } of await runtime.replan(report.spec.application, operations)) {
            console.log([operation, 'neu geplant', result.status, result.planId ?? '–'].join('\t'));
          }
        }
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
        const result = await runtime.execute(application, required(target, 'Operation'), input, { id: values.user ?? 'cli', roles }, {
          dryRun: values['dry-run'] === true,
        });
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
      case 'invalidate': {
        console.log(`${runtime.invalidate(required(target, 'Plan-ID')).id} invalidiert`);
        return 0;
      }
      case 'issues': {
        for (const issue of runtime.issues.list(values.app, values.all ? undefined : 'OPEN')) {
          console.log([issue.id, issue.app, issue.operation, issue.specVersion, issue.status, issue.type, issue.reason].join('\t'));
        }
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
      case 'stats': {
        console.log(['Anwendung', 'Operation', 'Ausführungen', 'Interpretive', 'Cached', 'KI-Aufrufe', 'Tokens ein', 'Tokens aus', 'Kosten USD', 'Dauer ms'].join('\t'));
        for (const row of runtime.audit.stats(values.app)) {
          console.log(
            [row.app, row.operation, row.executions, row.interpretive, row.cached, row.aiInvocations, row.tokensIn, row.tokensOut, row.costUsd.toFixed(6), row.durationMs].join('\t'),
          );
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
