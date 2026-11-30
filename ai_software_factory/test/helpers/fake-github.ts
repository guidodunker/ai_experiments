import type { Comment, GitHubApi, Issue } from '../../src/github/types.ts'

export type FakeIssue = Issue & { comments: Comment[] }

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

/** GitHub im Speicher. `calls` protokolliert schreibende Aufrufe in Reihenfolge. */
export function fakeGitHub(issues: FakeIssue[]) {
  const calls: string[] = []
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
      return issues.map(({ comments: _comments, ...rest }) => ({ ...rest, labels: [...rest.labels] }))
    },
    async listComments(number) {
      return [...find(number).comments]
    },
    async addComment(number, body) {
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
  }
  return { api, issues, calls }
}
