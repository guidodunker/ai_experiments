export type Issue = { number: number; title: string; body: string; labels: string[]; url: string }

/** `association` ist GitHubs `author_association`, z. B. OWNER, MEMBER, NONE. */
export type Comment = { body: string; createdAt: string; login: string; association: string }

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
}
