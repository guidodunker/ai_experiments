import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeByHead, publishAndMerge } from '../src/github/pulls.ts'
import { fakeGitHub } from './helpers/fake-github.ts'

test('mergeByHead: offenen PR des Branches mergen', async () => {
  const gh = fakeGitHub([])
  const pr = await gh.api.createPullRequest({ head: 'factory/issue-1', base: 'main', title: 'T', body: 'B' })
  assert.deepEqual(await mergeByHead(gh.api, 'factory/issue-1', '#1 T'), { merged: true, message: '' })
  assert.ok(gh.calls.includes(`mergePullRequest ${pr.number}`))
})

test('mergeByHead: ohne offenen PR nicht gemergt', async () => {
  const gh = fakeGitHub([])
  const result = await mergeByHead(gh.api, 'factory/issue-9', '#9 T')
  assert.equal(result.merged, false)
  assert.match(result.message, /kein offener Pull Request für factory\/issue-9/)
})

test('mergeByHead: nicht mergebar', async () => {
  const gh = fakeGitHub([], { mergeable: false })
  await gh.api.createPullRequest({ head: 'factory/issue-1', base: 'main', title: 'T', body: 'B' })
  assert.deepEqual(await mergeByHead(gh.api, 'factory/issue-1', '#1 T'), { merged: false, message: '405 not mergeable' })
})

test('publishAndMerge: legt den PR an und mergt ihn', async () => {
  const gh = fakeGitHub([])
  const pr = { head: 'factory/qs-1', base: 'main', title: 'QS #1: E2E-Tests', body: 'B' }
  assert.deepEqual(await publishAndMerge(gh.api, pr), { merged: true, message: '' })
  assert.deepEqual(gh.calls, ['createPullRequest factory/qs-1', 'mergePullRequest 100'])
})

test('publishAndMerge: vorhandenen PR wiederverwenden', async () => {
  const gh = fakeGitHub([])
  await gh.api.createPullRequest({ head: 'factory/qs-1', base: 'main', title: 'alt', body: 'alt' })
  gh.calls.length = 0
  await publishAndMerge(gh.api, { head: 'factory/qs-1', base: 'main', title: 'QS #1', body: 'B' })
  assert.deepEqual(gh.calls, ['mergePullRequest 100'])
})
