import { createGitHubService } from './github.js'
import {
  createJob,
  createJobLog,
  findActiveJobByIssueNumber,
  findJobByGitHubDeliveryId,
  findLatestJobByIssueNumber,
  updateJob
} from './storage.js'
import { parseIssueTemplate } from '../utils/issue-template.js'

const githubService = createGitHubService()
const issueLocks = new Map()

function getRepositoryInfo(payload) {
  const repository = payload.repository ?? {}

  return {
    owner: repository.owner?.login ?? repository.owner?.name ?? null,
    repo: repository.name ?? null
  }
}

function hasRequiredLabels(labels) {
  const normalizedLabels = new Set(
    (labels ?? []).map((label) => {
      return typeof label === 'string' ? label : label?.name
    })
  )

  return normalizedLabels.has('bug') && normalizedLabels.has('ai-fix')
}

function createIssueSummary(issue) {
  return `#${issue.number} ${issue.title ?? ''}`.trim()
}

function isDuplicateRejectedAttempt({ latestJob, issueSummary, rejectionMessage }) {
  if (!latestJob || latestJob.status !== 'rejected') {
    return false
  }

  return latestJob.summary === issueSummary && latestJob.error_message === rejectionMessage
}

async function safelyCommentOnIssue({ issueNumber, body, stage }) {
  try {
    await githubService.postIssueComment({ issueNumber, body })
  } catch (error) {
    createJobLog({
      stage,
      message: `Issue comment failed for #${issueNumber}: ${error.message}`
    })
  }
}

async function resolveIssueFromPayload(payload) {
  const payloadIssue = payload.issue ?? null

  if (!payloadIssue) {
    return null
  }

  const normalizedPayloadIssue = {
    number: payloadIssue.number,
    title: payloadIssue.title ?? '',
    body: payloadIssue.body ?? '',
    labels: payloadIssue.labels ?? []
  }

  if (normalizedPayloadIssue.body && normalizedPayloadIssue.labels.length > 0) {
    return normalizedPayloadIssue
  }

  const repositoryInfo = getRepositoryInfo(payload)

  try {
    const fetchedIssue = await githubService.fetchIssue({
      owner: repositoryInfo.owner,
      repo: repositoryInfo.repo,
      issueNumber: payloadIssue.number
    })

    if (fetchedIssue) {
      return fetchedIssue
    }
  } catch (error) {
    createJobLog({
      stage: 'webhook',
      message: `Issue fetch failed, fallback to payload: ${error.message}`
    })
  }

  return normalizedPayloadIssue
}

async function withIssueLock(issueNumber, handler) {
  const previousLock = issueLocks.get(issueNumber) ?? Promise.resolve()
  let releaseLock = null
  const nextLock = new Promise((resolve) => {
    releaseLock = resolve
  })

  issueLocks.set(issueNumber, previousLock.finally(() => nextLock))

  await previousLock

  try {
    return await handler()
  } finally {
    releaseLock()

    if (issueLocks.get(issueNumber) === nextLock) {
      issueLocks.delete(issueNumber)
    }
  }
}

export function createOrchestrator() {
  return {
    async handleGithubWebhook({ eventName, deliveryId, payload }) {
      createJobLog({
        stage: 'webhook',
        message: `Webhook received: event=${eventName} delivery=${deliveryId ?? 'missing'}`
      })

      if (eventName !== 'issues' || payload.action !== 'labeled') {
        createJobLog({
          stage: 'webhook',
          message: `Webhook ignored: unsupported event/action ${eventName}/${payload.action ?? 'missing'}`
        })

        return { status: 'ignored' }
      }

      if (deliveryId && findJobByGitHubDeliveryId(deliveryId)) {
        createJobLog({
          stage: 'webhook',
          message: `Webhook ignored: duplicate delivery ${deliveryId}`
        })

        return { status: 'duplicate' }
      }

      const payloadIssueNumber = payload.issue?.number ?? null

      if (!payloadIssueNumber) {
        createJobLog({
          stage: 'webhook',
          message: 'Webhook ignored: issue number missing'
        })

        return { status: 'ignored' }
      }

      return withIssueLock(payloadIssueNumber, async () => {
        if (deliveryId && findJobByGitHubDeliveryId(deliveryId)) {
          createJobLog({
            stage: 'webhook',
            message: `Webhook ignored after lock: duplicate delivery ${deliveryId}`
          })

          return { status: 'duplicate' }
        }

        const issue = await resolveIssueFromPayload(payload)

        if (!issue) {
          createJobLog({
            stage: 'webhook',
            message: 'Webhook ignored: issue payload missing'
          })

          return { status: 'ignored' }
        }

        if (!hasRequiredLabels(issue.labels)) {
          createJobLog({
            stage: 'webhook',
            message: `Webhook ignored: required labels missing for issue #${issue.number}`
          })

          return { status: 'ignored' }
        }

        if (findActiveJobByIssueNumber(issue.number)) {
          createJobLog({
            stage: 'queue',
            message: `Webhook ignored: active job already exists for issue #${issue.number}`
          })

          return { status: 'duplicate_issue' }
        }

        try {
          const openDraftPr = await githubService.findOpenAIDraftPr({
            issueNumber: issue.number
          })

          if (openDraftPr) {
            createJobLog({
              stage: 'queue',
              message: `Webhook ignored: open AI draft PR already exists for issue #${issue.number}`
            })

            return { status: 'duplicate_pr' }
          }
        } catch (error) {
          createJobLog({
            stage: 'queue',
            message: `Open draft PR lookup failed for issue #${issue.number}: ${error.message}`
          })
        }

        const validationResult = parseIssueTemplate(issue.body)

        if (!validationResult.isValid) {
          const rejectionMessage = `missing required sections: ${validationResult.missingSections.join(', ')}`
          const issueSummary = createIssueSummary(issue)
          const latestJob = findLatestJobByIssueNumber(issue.number)

          if (
            isDuplicateRejectedAttempt({
              latestJob,
              issueSummary,
              rejectionMessage
            })
          ) {
            createJobLog({
              stage: 'validation',
              message: `Webhook ignored: duplicate rejected issue #${issue.number}`
            })

            return { status: 'duplicate_rejected', jobId: latestJob.id }
          }

          const rejectedJobId = createJob({
            githubDeliveryId: deliveryId,
            issueNumber: issue.number,
            labelName: payload.label?.name ?? null,
            status: 'rejected',
            summary: issueSummary,
            errorMessage: rejectionMessage
          })

          createJobLog({
            jobId: rejectedJobId,
            stage: 'validation',
            message: `Issue rejected: missing ${validationResult.missingSections.join(', ')}`
          })

          await safelyCommentOnIssue({
            issueNumber: issue.number,
            body: `模板不完整，已拒绝进入 AI 修复流程。\n\n缺少字段：${validationResult.missingSections.join('、')}`,
            stage: 'validation'
          })

          return { status: 'rejected', jobId: rejectedJobId }
        }

        const jobId = createJob({
          githubDeliveryId: deliveryId,
          issueNumber: issue.number,
          labelName: payload.label?.name ?? null,
          status: 'accepted',
          summary: createIssueSummary(issue)
        })

        createJobLog({
          jobId,
          stage: 'queue',
          message: `Job accepted for issue #${issue.number}`
        })

        updateJob(jobId, { status: 'queued' })

        createJobLog({
          jobId,
          stage: 'queue',
          message: `Job queued for issue #${issue.number}`
        })

        await safelyCommentOnIssue({
          issueNumber: issue.number,
          body: '已进入 AI 处理，任务已入队，等待执行。',
          stage: 'queue'
        })

        return { status: 'queued', jobId }
      })
    }
  }
}
