import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ClaudeCodeLlm, findClaudeCommand, type ProcessResult } from '../../src/planner/claude-code.ts';
import { LlmUnavailableError, type LlmRequest } from '../../src/planner/llm.ts';
import { DEFAULT_CLAUDE_CODE_MODEL, llmFromEnv } from '../../src/planner/select.ts';

const request: LlmRequest = { purpose: 'plan:X', system: 'System', prompt: 'Prompt' };
const ok = (body: unknown): ProcessResult => ({ code: 0, stdout: JSON.stringify(body), stderr: '' });

test('Claude Code: System als Datei, Prompt über stdin, keine Werkzeuge, Antwort mit Tokens und Kosten', async () => {
  const calls: { command: string; args: string[]; input: string; system: string }[] = [];
  const llm = new ClaudeCodeLlm({
    model: 'sonnet',
    command: 'claude-test',
    run: async (command, args, input) => {
      const system = readFileSync(args[args.indexOf('--system-prompt-file') + 1]!, 'utf8');
      calls.push({ command, args, input, system });
      return ok({
        type: 'result',
        is_error: false,
        result: '{"plan":{}}',
        total_cost_usd: 0.0025,
        usage: { input_tokens: 2, cache_creation_input_tokens: 600, cache_read_input_tokens: 10, output_tokens: 9 },
        modelUsage: { 'claude-sonnet-5-5': {} },
      });
    },
  });
  assert.deepEqual(await llm.complete(request), {
    text: '{"plan":{}}',
    usage: { model: 'claude-sonnet-5-5', tokensIn: 612, tokensOut: 9, costUsd: 0.0025 },
  });
  assert.equal(llm.name, 'claude-code:sonnet');
  const call = calls[0]!;
  assert.equal(call.command, 'claude-test');
  assert.equal(call.input, 'Prompt');
  assert.equal(call.system, 'System');
  assert.equal(call.args[call.args.indexOf('--model') + 1], 'sonnet');
  assert.equal(call.args[call.args.indexOf('--tools') + 1], '');
  assert.equal(call.args[call.args.indexOf('--setting-sources') + 1], '');
  assert.ok(call.args.includes('-p') && call.args.includes('--no-session-persistence') && call.args.includes('--strict-mcp-config'));
});

test('Claude Code: Start-, Prozess- und Formatfehler machen das LLM unerreichbar', async () => {
  const withRun = (run: () => Promise<ProcessResult>) => new ClaudeCodeLlm({ model: 'm', command: 'c', run });
  await assert.rejects(
    withRun(async () => {
      throw new Error('spawn c ENOENT');
    }).complete(request),
    (error: unknown) => error instanceof LlmUnavailableError && /nicht startbar \(c\): spawn c ENOENT/.test(error.message),
  );
  await assert.rejects(withRun(async () => ({ code: 1, stdout: '', stderr: 'Not logged in' })).complete(request), /Code 1: Not logged in/);
  await assert.rejects(withRun(async () => ok({ is_error: true, result: 'Usage limit reached' })).complete(request), /Fehler: Usage limit reached/);
  await assert.rejects(withRun(async () => ok({ is_error: false, result: '' })).complete(request), /ohne Inhalt/);
  await assert.rejects(withRun(async () => ok({ is_error: 'nein' })).complete(request), /Antwort unerwartet/);
});

test('findClaudeCommand: AKR_CLAUDE_BIN, sonst unter Windows das claude.exe des npm-Pakets', () => {
  assert.equal(findClaudeCommand({ AKR_CLAUDE_BIN: 'C:/x/claude.exe' }, 'win32'), 'C:/x/claude.exe');
  assert.equal(findClaudeCommand({ PATH: '/usr/bin' }, 'linux'), 'claude');
  const npmDir = mkdtempSync(join(tmpdir(), 'akr-npm-'));
  const exe = join(npmDir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
  mkdirSync(join(exe, '..'), { recursive: true });
  writeFileSync(exe, '');
  writeFileSync(join(npmDir, 'claude.cmd'), '');
  assert.equal(findClaudeCommand({ PATH: npmDir }, 'win32'), exe);
  assert.equal(findClaudeCommand({ PATH: mkdtempSync(join(tmpdir(), 'akr-empty-')) }, 'win32'), 'claude');
});

test('llmFromEnv wählt Claude Code mit AKR_MODEL oder sonnet', async () => {
  assert.equal((await llmFromEnv({ AKR_LLM: 'claude-code', AKR_CLAUDE_BIN: 'c' })).name, `claude-code:${DEFAULT_CLAUDE_CODE_MODEL}`);
  assert.equal((await llmFromEnv({ AKR_LLM: 'claude-code', AKR_CLAUDE_BIN: 'c', AKR_MODEL: 'opus' })).name, 'claude-code:opus');
});
