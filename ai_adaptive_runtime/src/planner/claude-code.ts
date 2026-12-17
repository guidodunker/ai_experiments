import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { z } from 'zod';
import { LlmUnavailableError, type Llm, type LlmRequest, type LlmResponse } from './llm.ts';

export interface ProcessResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export type ProcessRunner = (command: string, args: string[], input: string, cwd: string) => Promise<ProcessResult>;

export interface ClaudeCodeOptions {
  model: string;
  command?: string;
  run?: ProcessRunner;
  timeoutMs?: number;
}

const ResultSchema = z.object({
  is_error: z.boolean().optional(),
  result: z.string().optional(),
  total_cost_usd: z.number().optional(),
  usage: z
    .object({
      input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
      cache_creation_input_tokens: z.number().optional(),
      cache_read_input_tokens: z.number().optional(),
    })
    .optional(),
  modelUsage: z.record(z.string(), z.unknown()).optional(),
});

/** Ruft die Claude-Code-CLI (`claude -p`) auf; sie nutzt das dort angemeldete Konto und damit dessen Kontingent. */
export class ClaudeCodeLlm implements Llm {
  readonly name: string;
  readonly #model: string;
  readonly #command: string;
  readonly #run: ProcessRunner;
  readonly #timeoutMs: number;

  constructor(options: ClaudeCodeOptions) {
    this.name = `claude-code:${options.model}`;
    this.#model = options.model;
    this.#command = options.command ?? findClaudeCommand(process.env);
    this.#timeoutMs = options.timeoutMs ?? 300_000;
    this.#run = options.run ?? ((command, args, input, cwd) => runProcess(command, args, input, cwd, this.#timeoutMs));
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    // A neutral working directory and no setting sources keep CLAUDE.md files, hooks and project settings out of the call.
    const workDir = mkdtempSync(join(tmpdir(), 'akr-claude-'));
    const systemFile = join(workDir, `system-${randomUUID()}.txt`);
    writeFileSync(systemFile, request.system);
    const args = [
      '-p',
      '--output-format',
      'json',
      '--model',
      this.#model,
      '--system-prompt-file',
      systemFile,
      '--tools',
      '',
      '--strict-mcp-config',
      '--setting-sources',
      '',
      '--no-session-persistence',
    ];
    let result: ProcessResult;
    try {
      result = await this.#run(this.#command, args, request.prompt, workDir);
    } catch (error) {
      throw new LlmUnavailableError(`Claude Code nicht startbar (${this.#command}): ${(error as Error).message}`);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
    let body: unknown;
    try {
      body = JSON.parse(result.stdout);
    } catch {
      const detail = (result.stderr || result.stdout).trim().slice(0, 300);
      throw new LlmUnavailableError(`Claude Code endet mit Code ${result.code}: ${detail || 'keine Ausgabe'}`);
    }
    const parsed = ResultSchema.safeParse(body);
    if (!parsed.success) throw new LlmUnavailableError(`Claude-Code-Antwort unerwartet:\n${z.prettifyError(parsed.error)}`);
    const data = parsed.data;
    if (data.is_error || result.code !== 0) throw new LlmUnavailableError(`Claude Code meldet einen Fehler: ${(data.result ?? '').slice(0, 300)}`);
    if (!data.result) throw new LlmUnavailableError('Claude-Code-Antwort ohne Inhalt');
    const usage = data.usage ?? {};
    return {
      text: data.result,
      usage: {
        model: Object.keys(data.modelUsage ?? {})[0] ?? this.#model,
        tokensIn: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
        tokensOut: usage.output_tokens ?? 0,
        costUsd: data.total_cost_usd ?? 0,
      },
    };
  }
}

/**
 * Sucht das ausführbare `claude`. Unter Windows legt npm nur `claude.cmd` in den PATH, und Node startet .cmd-Dateien
 * nicht ohne Shell; deshalb das claude.exe aus dem npm-Paket daneben.
 */
export function findClaudeCommand(env: Record<string, string | undefined>, platform: NodeJS.Platform = process.platform): string {
  const configured = env.AKR_CLAUDE_BIN?.trim();
  if (configured) return configured;
  if (platform !== 'win32') return 'claude';
  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)) {
    const exe = join(dir, 'claude.exe');
    if (existsSync(exe)) return exe;
    const npmExe = join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
    if (existsSync(join(dir, 'claude.cmd')) && existsSync(npmExe)) return npmExe;
  }
  return 'claude';
}

function runProcess(command: string, args: string[], input: string, cwd: string, timeoutMs: number): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, timeout: timeoutMs, windowsHide: true });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8') }));
    child.stdin.end(input);
  });
}
