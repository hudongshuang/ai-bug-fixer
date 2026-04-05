import crypto from 'node:crypto'
import { Octokit } from 'octokit'
import { getEnv } from '../utils/env.js'
import { getIssueBranchName, parseRepositoryFromCloneUrl } from '../utils/repo.js'

function createSignature(secret, rawBody) {
  return `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`
}

function normalizeIssue(issue) {
  if (!issue) {
    return null
  }

  return {
    number: issue.number,
    title: issue.title ?? '',
    body: issue.body ?? '',
    labels: issue.labels ?? []
  }
}

export function createGitHubService() {
  const env = getEnv()
  const octokit = env.GITHUB_TOKEN ? new Octokit({ auth: env.GITHUB_TOKEN }) : null
  const repositoryInfo = parseRepositoryFromCloneUrl()

  return {
    getRepositoryInfo() {
      return repositoryInfo
    },

    verifyWebhookSignature({ rawBody, signature }) {
      if (!env.GITHUB_WEBHOOK_SECRET) {
        return false
      }

      if (!signature) {
        return false
      }

      const expectedSignature = createSignature(env.GITHUB_WEBHOOK_SECRET, rawBody)
      const expectedBuffer = Buffer.from(expectedSignature)
      const actualBuffer = Buffer.from(signature)

      if (expectedBuffer.length !== actualBuffer.length) {
        return false
      }

      return crypto.timingSafeEqual(expectedBuffer, actualBuffer)
    },

    async fetchIssue({ owner = repositoryInfo?.owner, repo = repositoryInfo?.repo, issueNumber }) {
      if (!octokit || !owner || !repo || !issueNumber) {
        return null
      }

      const response = await octokit.rest.issues.get({
        owner,
        repo,
        issue_number: issueNumber
      })

      return normalizeIssue(response.data)
    },

    async getDefaultBranch({ owner = repositoryInfo?.owner, repo = repositoryInfo?.repo } = {}) {
      if (!octokit || !owner || !repo) {
        return null
      }

      const response = await octokit.rest.repos.get({ owner, repo })

      return response.data.default_branch ?? null
    },

    async postIssueComment({ issueNumber, body, owner = repositoryInfo?.owner, repo = repositoryInfo?.repo }) {
      if (!octokit || !owner || !repo || !issueNumber || !body) {
        return { skipped: true }
      }

       const existingComments = await octokit.rest.issues.listComments({
        owner,
        repo,
        issue_number: issueNumber,
        per_page: 10
      })

      const latestComment = existingComments.data.at(-1) ?? null

      if (latestComment?.body?.trim() === body.trim()) {
        return {
          skipped: true,
          reason: 'duplicate_comment'
        }
      }

      const response = await octokit.rest.issues.createComment({
        owner,
        repo,
        issue_number: issueNumber,
        body
      })

      return response.data
    },

    async findOpenAIDraftPr({ issueNumber, owner = repositoryInfo?.owner, repo = repositoryInfo?.repo }) {
      if (!octokit || !owner || !repo || !issueNumber) {
        return null
      }

      const branchName = getIssueBranchName(issueNumber)
      const response = await octokit.rest.pulls.list({
        owner,
        repo,
        state: 'open',
        head: `${owner}:${branchName}`
      })

      return response.data.find((pullRequest) => pullRequest.state === 'open') ?? null
    },

    async createDraftPullRequest({
      issueNumber,
      title,
      body,
      head,
      base,
      owner = repositoryInfo?.owner,
      repo = repositoryInfo?.repo
    }) {
      if (!octokit || !owner || !repo) {
        throw new Error('GitHub client is not available for pull request creation')
      }

      const response = await octokit.rest.pulls.create({
        owner,
        repo,
        title: title || `fix: issue #${issueNumber}`,
        body,
        head,
        base,
        draft: true
      })

      return response.data
    }
  }
}
