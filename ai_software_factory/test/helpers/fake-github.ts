import type { Comment, GitHubApi, Issue, NewPullRequest, PullRequest } from '../../src/github/types.ts'

export type FakeIssue = Issue & { comments: Comment[]; closed?: boolean }
export type FakePull = PullRequest & NewPullRequest & { comments: string[]; merged: boolean }

let clock = 0

/** Kommentare bekommen aufsteigende Zeitstempel in der Reihenfolge ihrer Erzeugung. */
export function comment(body: string, association = 'OWNER', login = 'owner'): Comment {
  clock++
  return { body, createdAt: new Date(Date.UTC(2026, 10, 27, 10, 0, clock)).toISOString(), login, association }
}

export function issue(
  number: number,
  labels: string[],
  body = 'Notizen anlegen und auflisten',
  comments: Comment[] = [],
): FakeIssue {
  return { number, title: `Ticket ${number}`, body, labels, url: `https://github.com/o/r/issues/${number}`, comments }
}

/**
 * GitHub im Speicher. `calls` protokolliert schreibende Aufrufe in Reihenfolge.
 * PR-Nummern beginnen bei 100, damit sie nicht mit Issue-Nummern kollidieren.
 */
export function fakeGitHub(issues: FakeIssue[], options: { mergeable?: boolean } = {}) {
  const calls: string[] = []
  const pulls: FakePull[] = []
  const find = (number: number): FakeIssue => {
    const found = issues.find((i) => i.number === number)
    if (found === undefined) throw new Error(`#${number} unbekannt`)
    return found
  }
  const api: GitHubApi = {
    repo: 'o/r',
    async getRepo() {},
    async ensureLabels(names) {
      calls.push(`ensureLabels ${names.join(',')}`)
    },
    async listOpenIssues() {
      return issues
        .filter((i) => i.closed !== true)
        .map(({ comments: _comments, closed: _closed, ...rest }) => ({ ...rest, labels: [...rest.labels] }))
    },
    async listComments(number) {
      return [...find(number).comments]
    },
    async addComment(number, body) {
      const pull = pulls.find((p) => p.number === number)
      if (pull !== undefined) {
        calls.push(`addComment PR ${number}`)
        pull.comments.push(body)
        return
      }
      calls.push(`addComment #${number}`)
      find(number).comments.push(comment(body))
    },
    async updateBody(number, body) {
      calls.push(`updateBody #${number}`)
      find(number).body = body
    },
    async setLabels(number, labels) {
      calls.push(`setLabels #${number} ${labels.join(',')}`)
      find(number).labels = [...labels]
    },
    async createIssue(created) {
      const number = Math.max(0, ...issues.map((i) => i.number)) + 1
      calls.push(`createIssue #${number} ${created.title}`)
      issues.push({ ...created, labels: [...created.labels], number, url: `https://github.com/o/r/issues/${number}`, comments: [] })
      return number
    },
    async closeIssue(number) {
      calls.push(`closeIssue #${number}`)
      find(number).closed = true
    },
    async findPullRequest(head) {
      const pull = pulls.find((p) => p.head === head && !p.merged)
      return pull === undefined ? undefined : { number: pull.number, url: pull.url }
    },
    async createPullRequest(pr) {
      calls.push(`createPullRequest ${pr.head}`)
      const number = 100 + pulls.length
      const url = `https://github.com/o/r/pull/${number}`
      pulls.push({ ...pr, number, url, comments: [], merged: false })
      return { number, url }
    },
    async mergePullRequest(number) {
      calls.push(`mergePullRequest ${number}`)
      const pull = pulls.find((p) => p.number === number)
      if (pull === undefined || options.mergeable === false) return { merged: false, message: '405 not mergeable' }
      pull.merged = true
      return { merged: true, message: '' }
    },
  }
  return { api, issues, pulls, calls }
}
