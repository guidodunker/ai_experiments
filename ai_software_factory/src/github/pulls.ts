import type { GitHubApi, MergeResult } from './types.ts'

export async function mergeByHead(api: GitHubApi, head: string, title: string): Promise<MergeResult> {
  const pr = await api.findPullRequest(head)
  if (pr === undefined) return { merged: false, message: `kein offener Pull Request für ${head}` }
  return api.mergePullRequest(pr.number, title)
}
