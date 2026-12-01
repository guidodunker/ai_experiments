import { test } from 'node:test'
import assert from 'node:assert/strict'
import { githubClient } from '../src/github/client.ts'

type Call = { url: string; method: string; headers: Record<string, string>; body?: string }

function fakeFetch(responses: (Response | Error)[]) {
  const calls: Call[] = []
  const fetchFn = async (url: string, init: RequestInit): Promise<Response> => {
    calls.push({
      url,
      method: init.method ?? 'GET',
      headers: init.headers as Record<string, string>,
      body: init.body as string | undefined,
    })
    const next = responses.shift()
    if (next === undefined) throw new Error('keine Antwort mehr vorbereitet')
    if (next instanceof Error) throw next
    return next
  }
  return { fetchFn, calls }
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

const rawIssue = (number: number, extra: object = {}) => ({
  number,
  title: `T${number}`,
  body: 'B',
  labels: [{ name: 'status:neu' }],
  html_url: `https://github.com/o/r/issues/${number}`,
  ...extra,
})

function client(responses: (Response | Error)[]) {
  const fake = fakeFetch(responses)
  const waits: number[] = []
  const api = githubClient('ghp_geheim', 'o/r', { fetch: fake.fetchFn, sleep: async (ms) => void waits.push(ms) })
  return { api, calls: fake.calls, waits }
}

test('Header mit Token und API-Version', async () => {
  const { api, calls } = client([json(200, { full_name: 'o/r' })])
  await api.getRepo()
  assert.equal(calls[0]?.url, 'https://api.github.com/repos/o/r')
  assert.equal(calls[0]?.headers.Authorization, 'Bearer ghp_geheim')
  assert.equal(calls[0]?.headers['X-GitHub-Api-Version'], '2022-11-28')
})

test('503, dann Netzfehler, dann Erfolg: zwei Wiederholungen mit 1 s und 2 s', async () => {
  const { api, waits } = client([json(503, { message: 'down' }), new Error('ECONNRESET'), json(200, [rawIssue(7)])])
  const issues = await api.listOpenIssues()
  assert.deepEqual(
    issues.map((i) => i.number),
    [7],
  )
  assert.deepEqual(waits, [1000, 2000])
})

test('404 wird nicht wiederholt und nennt die Meldung', async () => {
  const { api, waits } = client([json(404, { message: 'Not Found' })])
  await assert.rejects(api.getRepo(), /GitHub GET \/repos\/o\/r: 404 Not Found/)
  assert.deepEqual(waits, [])
})

test('listOpenIssues folgt dem Link-Header und lässt Pull Requests weg', async () => {
  const next = 'https://api.github.com/repos/o/r/issues?state=open&per_page=100&page=2'
  const { api, calls } = client([
    json(200, [rawIssue(1), rawIssue(2, { pull_request: {} })], { link: `<${next}>; rel="next"` }),
    json(200, [rawIssue(3)]),
  ])
  const issues = await api.listOpenIssues()
  assert.deepEqual(
    issues.map((i) => i.number),
    [1, 3],
  )
  assert.deepEqual(issues[0]?.labels, ['status:neu'])
  assert.equal(calls[0]?.url, 'https://api.github.com/repos/o/r/issues?state=open&per_page=100')
  assert.equal(calls[1]?.url, next)
})

test('ensureLabels legt fehlende Labels an und fragt kein zweites Mal', async () => {
  const { api, calls } = client([json(404, {}), json(201, {})])
  await api.ensureLabels(['status:neu'])
  await api.ensureLabels(['status:neu'])
  assert.equal(calls.length, 2)
  assert.equal(calls[1]?.method, 'POST')
  assert.deepEqual(JSON.parse(calls[1]?.body ?? '{}'), { name: 'status:neu', color: 'ededed' })
})

test('listComments: fehlende Autor-Angabe gilt als fremd', async () => {
  const { api } = client([
    json(200, [
      { body: 'a', created_at: '2026-11-27T10:00:00Z', user: { login: 'x' }, author_association: 'OWNER' },
      { body: null, created_at: '2026-11-27T10:01:00Z', user: null },
    ]),
  ])
  assert.deepEqual(await api.listComments(1), [
    { body: 'a', createdAt: '2026-11-27T10:00:00Z', login: 'x', association: 'OWNER' },
    { body: '', createdAt: '2026-11-27T10:01:00Z', login: 'unbekannt', association: 'NONE' },
  ])
})

test('setLabels, updateBody, addComment schreiben an die richtigen Pfade', async () => {
  const { api, calls } = client([json(200, []), json(200, {}), json(201, {})])
  await api.setLabels(4, ['status:qs'])
  await api.updateBody(4, 'neu')
  await api.addComment(4, 'Hallo')
  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.url.replace('https://api.github.com', '')} ${c.body}`),
    [
      'PUT /repos/o/r/issues/4/labels {"labels":["status:qs"]}',
      'PATCH /repos/o/r/issues/4 {"body":"neu"}',
      'POST /repos/o/r/issues/4/comments {"body":"Hallo"}',
    ],
  )
})

test('findPullRequest: offener PR über owner:branch', async () => {
  const { api, calls } = client([json(200, [{ number: 7, html_url: 'https://github.com/o/r/pull/7' }])])
  assert.deepEqual(await api.findPullRequest('factory/issue-1'), { number: 7, url: 'https://github.com/o/r/pull/7' })
  assert.equal(calls[0]?.url, 'https://api.github.com/repos/o/r/pulls?state=open&head=o%3Afactory%2Fissue-1')
})

test('findPullRequest: keiner offen', async () => {
  const { api } = client([json(200, [])])
  assert.equal(await api.findPullRequest('factory/issue-1'), undefined)
})

test('createPullRequest: POST mit head, base, title, body', async () => {
  const { api, calls } = client([json(201, { number: 8, html_url: 'https://github.com/o/r/pull/8' })])
  const pr = await api.createPullRequest({ head: 'factory/issue-1', base: 'main', title: '#1 T', body: 'B' })
  assert.deepEqual(pr, { number: 8, url: 'https://github.com/o/r/pull/8' })
  assert.equal(calls[0]?.method, 'POST')
  assert.equal(calls[0]?.url, 'https://api.github.com/repos/o/r/pulls')
  assert.deepEqual(JSON.parse(calls[0]?.body ?? ''), { head: 'factory/issue-1', base: 'main', title: '#1 T', body: 'B' })
})

test('mergePullRequest: Squash mit Titel', async () => {
  const { api, calls } = client([json(200, { merged: true })])
  assert.deepEqual(await api.mergePullRequest(8, '#1 T'), { merged: true, message: '' })
  assert.equal(calls[0]?.method, 'PUT')
  assert.equal(calls[0]?.url, 'https://api.github.com/repos/o/r/pulls/8/merge')
  assert.deepEqual(JSON.parse(calls[0]?.body ?? ''), { merge_method: 'squash', commit_title: '#1 T' })
})

test('createIssue: POST mit Titel, Text und Labels, liefert die Nummer', async () => {
  const { api, calls } = client([json(201, { number: 12 })])
  const number = await api.createIssue({ title: 'Bug: X', body: 'blockiert #1', labels: ['typ:bug'] })
  assert.equal(number, 12)
  assert.equal(calls[0]?.method, 'POST')
  assert.equal(calls[0]?.url, 'https://api.github.com/repos/o/r/issues')
  assert.deepEqual(JSON.parse(calls[0]?.body ?? ''), { title: 'Bug: X', body: 'blockiert #1', labels: ['typ:bug'] })
})

test('closeIssue: PATCH auf closed', async () => {
  const { api, calls } = client([json(200, {})])
  await api.closeIssue(3)
  assert.equal(calls[0]?.method, 'PATCH')
  assert.equal(calls[0]?.url, 'https://api.github.com/repos/o/r/issues/3')
  assert.deepEqual(JSON.parse(calls[0]?.body ?? ''), { state: 'closed', state_reason: 'completed' })
})

test('mergePullRequest: 405 ist ein Ergebnis, kein Fehler', async () => {
  const { api } = client([json(405, { message: 'Pull Request is not mergeable' })])
  assert.deepEqual(await api.mergePullRequest(8, '#1 T'), {
    merged: false,
    message: '405 Pull Request is not mergeable',
  })
})
