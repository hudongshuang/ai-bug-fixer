import { getEnv } from './env.js'

export function parseRepositoryFromCloneUrl(cloneUrl = getEnv().REPO_CLONE_URL) {
  if (!cloneUrl) {
    return null
  }

  try {
    const url = new URL(cloneUrl)
    const pathname = url.pathname.replace(/^\/+/, '').replace(/\.git$/, '')
    const [owner, repo] = pathname.split('/')

    if (!owner || !repo) {
      return null
    }

    return {
      owner,
      repo,
      cloneUrl
    }
  } catch {
    return null
  }
}

export function getIssueBranchName(issueNumber) {
  return `ai-fix/issue-${issueNumber}`
}
