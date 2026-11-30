export type Issue = { number: number; title: string; body: string; labels: string[]; url: string }

/** `association` ist GitHubs `author_association`, z. B. OWNER, MEMBER, NONE. */
export type Comment = { body: string; createdAt: string; login: string; association: string }

export type PullRequest = { number: number; url: string }
export type NewPullRequest = { head: string; base: string; title: string; body: string }
export type MergeResult = { merged: boolean; message: string }
export type NewIssue = { title: string; body: string; labels: string[] }

/** Die REST-Aufrufe für das Produkt-Repo. Echt in `client.ts`, in Tests ein Fake. */
export type GitHubApi = {
  repo: string
  /** Wirft, wenn Token oder Repo nicht stimmen */
  getRepo(): Promise<void>
  /** Legt fehlende Labels an */
  ensureLabels(names: string[]): Promise<void>
  /** Alle offenen Issues ohne Pull Requests */
  listOpenIssues(): Promise<Issue[]>
  /** Alle Seiten, älteste zuerst */
  listComments(number: number): Promise<Comment[]>
  addComment(number: number, body: string): Promise<void>
  updateBody(number: number, body: string): Promise<void>
  /** Ersetzt alle Labels */
  setLabels(number: number, labels: string[]): Promise<void>
  /** Liefert die Nummer des neuen Issues */
  createIssue(issue: NewIssue): Promise<number>
  closeIssue(number: number): Promise<void>
  /** Offener PR aus einem Branch dieses Repos */
  findPullRequest(head: string): Promise<PullRequest | undefined>
  createPullRequest(pr: NewPullRequest): Promise<PullRequest>
  /** Squash-Merge. 405 (nicht mergebar) und 409 (Head geändert) sind Ergebnisse, keine Fehler. */
  mergePullRequest(number: number, title: string): Promise<MergeResult>
}
