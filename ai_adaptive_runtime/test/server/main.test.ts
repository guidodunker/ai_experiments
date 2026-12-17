import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempDbPath } from '../helpers/runtime.ts';
import { SPEC_V1 } from '../helpers/spec.ts';

const projectRoot = fileURLToPath(new URL('../..', import.meta.url));

test('web:api startet mit dem Fake-LLM und beantwortet Anfragen', async () => {
  const specDir = mkdtempSync(join(tmpdir(), 'akr-main-'));
  writeFileSync(join(specDir, 'spec.yaml'), SPEC_V1);
  const child = spawn(process.execPath, ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'src/server/main.ts'], {
    cwd: projectRoot,
    env: { ...process.env, AKR_LLM: 'fake', AKR_DB: tempDbPath(), AKR_SPEC_DIR: specDir, AKR_WEB_PORT: '0' },
  });
  try {
    const base = await new Promise<string>((resolve, reject) => {
      let output = '';
      child.stdout.on('data', (chunk: Buffer) => {
        output += chunk.toString();
        const match = /http:\/\/127\.0\.0\.1:\d+/.exec(output);
        if (match) resolve(match[0]);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        output += chunk.toString();
      });
      child.once('exit', (code) => reject(new Error(`Server beendet mit ${code}: ${output}`)));
    });
    assert.deepEqual(await (await fetch(`${base}/api/files`)).json(), [{ path: 'spec.yaml', application: 'OrderManagement', version: '1.0' }]);
    const chat = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Hallo' }], source: SPEC_V1 }),
    });
    assert.equal(((await chat.json()) as { message: string }).message, 'Fake-LLM: Ich ändere nichts.');
  } finally {
    child.kill();
  }
});
