import type { GitHubApi, MergeResult, NewPullRequest } from './types.ts'

export async function mergeByHead(api: GitHubApi, head: string, title: string): Promise<MergeResult> {
  const pr = await api.findPullRequest(head)
  if (pr === undefined) return { merged: false, message: `kein offener Pull Request für ${head}` }
  return api.mergePullRequest(pr.number, title)
}

/** Für Branches ohne Code-Review, die E2E-Tests der QS: PR anlegen oder wiederverwenden, dann mergen. */
export async function publishAndMerge(api: GitHubApi, pr: NewPullRequest): Promise<MergeResult> {
  const existing = (await api.findPullRequest(pr.head)) ?? (await api.createPullRequest(pr))
  return api.mergePullRequest(existing.number, pr.title)
}
