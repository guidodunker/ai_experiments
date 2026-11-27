import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runFile, withoutSecrets } from '../src/command.ts'

test('withoutSecrets entfernt Tokens und Git-Auth-Header', () => {
  const env = withoutSecrets({
    PATH: 'p',
    GITHUB_TOKEN: 't',
    OPENROUTER_API_KEY: 'k',
    ANTHROPIC_API_KEY: 'a',
    ANTHROPIC_AUTH_TOKEN: 'b',
    GIT_CONFIG_VALUE_0: 'h',
  })
  assert.deepEqual(env, { PATH: 'p' })
})

test('runFile liefert Exit-Code und stdout', async () => {
  const result = await runFile(process.execPath, ['-e', 'process.stdout.write("hi"); process.exit(3)'], process.cwd())
  assert.equal(result.code, 3)
  assert.equal(result.stdout, 'hi')
})
