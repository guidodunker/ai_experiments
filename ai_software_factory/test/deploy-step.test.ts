import { test } from 'node:test'
import assert from 'node:assert/strict'
import { markerOf, withMarker } from '../src/github/markers.ts'
import type { Comment } from '../src/github/types.ts'
import type { Status } from '../src/lifecycle.ts'
import { MAX_DEPLOY_FAILURES, createDeployStep, createDeployedStep } from '../src/steps/deploy.ts'
import { fakeDeployer } from './helpers/fake-deployer.ts'
import { comment, issue } from './helpers/fake-github.ts'

const SHA = 'abc1234def5678abc1234def5678abc1234def56'

const ctx = (status: Status, comments: Comment[] = []) => ({
  issue: issue(1, [`status:${status}`]),
  comments,
  status,
  runId: 'r9',
})

test('merged: Deployment klappt, deployed mit Stand und URL', async () => {
  const fake = fakeDeployer()
  const outcome = await createDeployStep({ deployer: fake.deployer, productHead: SHA })(ctx('merged'))
  assert.equal(outcome.status, 'deployed')
  assert.deepEqual(fake.calls, [`deploy ${SHA}`])
  assert.deepEqual(markerOf(outcome.comments[0] ?? ''), { kind: 'deployed', role: 'fabrik', run: 'r9', base: SHA })
  assert.match(outcome.comments[0] ?? '', /abc1234.*http:\/\/127\.0\.0\.1:3100/)
  assert.deepEqual(outcome.runs, [])
})

test('merged: Deployment scheitert, zurück in die Implementierung mit Log', async () => {
  const fake = fakeDeployer({ results: [{ ok: false, step: 'build', output: 'vite: Fehler in App.tsx' }] })
  const outcome = await createDeployStep({ deployer: fake.deployer, productHead: SHA })(ctx('merged'))
  assert.equal(outcome.status, 'implementierung')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'deploy-failed')
  assert.match(outcome.comments[0] ?? '', /`build`[\s\S]*vite: Fehler in App\.tsx/)
  assert.match(outcome.comments[0] ?? '', /vorherige Version läuft weiter/)
})

test('merged: zu oft gescheitert, eskaliert', async () => {
  const fake = fakeDeployer({ results: [{ ok: false, step: 'start', output: 'EADDRINUSE' }] })
  const previous = Array.from({ length: MAX_DEPLOY_FAILURES - 1 }, (_, i) =>
    comment(withMarker({ kind: 'deploy-failed', role: 'fabrik', run: `d${i}` }, 'x')),
  )
  const outcome = await createDeployStep({ deployer: fake.deployer, productHead: SHA })(ctx('merged', previous))
  assert.equal(outcome.status, 'eskaliert')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'escalated')
})

test('deployed: App läuft, weiter zur QS', async () => {
  const fake = fakeDeployer({ running: [true] })
  const outcome = await createDeployedStep(fake.deployer)(ctx('deployed'))
  assert.equal(outcome.status, 'qs')
  assert.deepEqual(outcome.comments, [])
})

test('deployed: App läuft nicht und startet nicht, neues Deployment', async () => {
  const fake = fakeDeployer({ running: [false] })
  const outcome = await createDeployedStep(fake.deployer)(ctx('deployed'))
  assert.equal(outcome.status, 'merged')
  assert.equal(markerOf(outcome.comments[0] ?? '')?.kind, 'redeploy')
})
