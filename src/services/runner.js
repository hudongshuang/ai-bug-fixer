import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createGitHubService } from './github.js'
import { createJobLog, getJobsByStatuses, getNextQueuedJob, updateJob } from './storage.js'
import { extractIssueAttachments, downloadImages } from '../utils/attachments.js'
import { runCommand } from '../utils/command.js'
import { buildPullRequestBody } from '../utils/codex-report.js'
import { parseIssueTemplate } from '../utils/issue-template.js'
import { getEnv } from '../utils/env.js'
import { detectPackageManager } from '../utils/package-manager.js'
import { getIssueBranchName } from '../utils/repo.js'

const DEFAULT_WORKER_INTERVAL_MS = 1000
const HEARTBEAT_UPDATE = () => new Date().toISOString()
const githubService = createGitHubService()

function now() {
  return new Date().toISOString()
}

function logJob(jobId, stage, message) {
  createJobLog({
    jobId,
    stage,
    message
  })
}

function updateHeartbeat(jobId) {
  updateJob(jobId, {
    heartbeat_at: HEARTBEAT_UPDATE()
  })
}

function summarizeCommandResult(result) {
  const parts = []

  if (result.stdout) {
    parts.push(`stdout: ${result.stdout}`)
  }

  if (result.stderr) {
    parts.push(`stderr: ${result.stderr}`)
  }

  return parts.join('\n').trim()
}

async function runJobCommand({ jobId, stage, command, args, cwd, env, stdin }) {
  logJob(jobId, stage, `${stage} started`)

  const result = await runCommand({
    command,
    args,
    cwd,
    env,
    stdin,
    onHeartbeat: () => {
      updateHeartbeat(jobId)
    }
  })

  if (result.code !== 0) {
    throw new Error(`${stage} failed (exit ${result.code})\n${summarizeCommandResult(result)}`)
  }

  if (result.stdout || result.stderr) {
    logJob(jobId, stage, summarizeCommandResult(result))
  }

  return result
}

function buildGitEnv() {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0'
  }
}

function createGitAskPassScript(workspacePath) {
  const scriptPath = path.join(workspacePath, 'git-askpass.sh')
  const content = `#!/bin/sh
case "$1" in
  *Username*) printf "%s" "$GIT_ASKPASS_USERNAME" ;;
  *) printf "%s" "$GIT_ASKPASS_PASSWORD" ;;
esac
`

  writeFileSync(scriptPath, content, 'utf8')
  chmodSync(scriptPath, 0o700)

  return scriptPath
}

function buildGitEnvWithAuth(env, askPassPath) {
  return {
    ...buildGitEnv(),
    GIT_ASKPASS: askPassPath,
    GIT_ASKPASS_USERNAME: 'x-access-token',
    GIT_ASKPASS_PASSWORD: env.GITHUB_TOKEN
  }
}

function buildCodexPrompt({ issue, templateSections, attachmentText, imageCount }) {
  return `你正在一个前端仓库中修复 GitHub Issue。

Issue #${issue.number}: ${issue.title}

## 问题描述

${templateSections['问题描述'] ?? ''}

## 期望结果

${templateSections['期望结果'] ?? ''}

## 实际结果

${templateSections['实际结果'] ?? ''}

## 截图或报错信息

${attachmentText || '无'}

附加说明：

- 若本次传入了图片附件，请结合图片理解问题
- 直接在当前仓库修改代码，不要要求人工手动修改
- 不要切换到默认分支之外以外的无关分支
- 任务完成后，请严格使用以下 Markdown 标题输出最终总结：

## 问题摘要
## 根因分析
## 修改说明
## 验证结果
## 风险说明

补充信息：

- 附件图片数量：${imageCount}
- runner 会在你执行结束后单独运行 lint 和 build，你在最终输出里不要伪造真实验证结果`
}

async function safelyCommentOnFailure({ issueNumber, body, jobId }) {
  try {
    await githubService.postIssueComment({ issueNumber, body })
  } catch (error) {
    logJob(jobId, 'comment', `Failure comment skipped: ${error.message}`)
  }
}

async function runRealExecution(job) {
  const env = getEnv()
  const issue = await githubService.fetchIssue({ issueNumber: job.issue_number })

  if (!issue) {
    throw new Error(`Issue #${job.issue_number} could not be loaded from GitHub`)
  }

  const validationResult = parseIssueTemplate(issue.body)

  if (!validationResult.isValid) {
    throw new Error(`Issue template became invalid before execution: ${validationResult.missingSections.join(', ')}`)
  }

  const workspacePath = path.resolve(process.cwd(), 'workspaces', `issue-${job.issue_number}`)
  const repoPath = path.join(workspacePath, 'repo')
  const attachmentsPath = path.join(workspacePath, 'attachments')
  const codexReportPath = path.join(workspacePath, 'codex-last-message.md')
  const branchName = getIssueBranchName(job.issue_number)

  rmSync(workspacePath, { force: true, recursive: true })
  mkdirSync(workspacePath, { recursive: true })
  mkdirSync(attachmentsPath, { recursive: true })

  updateJob(job.id, {
    status: 'running',
    started_at: job.started_at ?? now(),
    heartbeat_at: now(),
    workspace_path: workspacePath,
    branch_name: branchName
  })

  logJob(job.id, 'worker', `Worker claimed queued job ${job.id}`)

  const { imageUrls, textContent } = extractIssueAttachments(
    validationResult.sections['截图或报错信息'] ?? '',
    issue.body
  )

  const imagePaths = await downloadImages({
    imageUrls,
    attachmentsDir: attachmentsPath,
    logger: (message) => {
      logJob(job.id, 'attachments', message)
    }
  })

  if (imageUrls.length > 0) {
    logJob(job.id, 'attachments', `Attachment summary: requested=${imageUrls.length} downloaded=${imagePaths.length}`)
  }

  const askPassPath = createGitAskPassScript(workspacePath)
  const gitEnv = buildGitEnvWithAuth(env, askPassPath)

  let defaultBranch = null

  try {
    defaultBranch = await githubService.getDefaultBranch()
  } catch (error) {
    logJob(job.id, 'git-default-branch', `GitHub default branch lookup failed: ${error.message}`)
  }

  if (!defaultBranch) {
    throw new Error('Default branch could not be resolved before clone')
  }

  await runJobCommand({
    jobId: job.id,
    stage: 'git-clone',
    command: 'git',
    args: [
      '-c',
      'credential.helper=',
      'clone',
      '--depth',
      '1',
      '--single-branch',
      '--branch',
      defaultBranch,
      env.REPO_CLONE_URL,
      repoPath
    ],
    env: gitEnv
  })

  await runJobCommand({
    jobId: job.id,
    stage: 'git-branch',
    command: 'git',
    args: ['checkout', '-b', branchName, `origin/${defaultBranch}`],
    cwd: repoPath,
    env: gitEnv
  })

  await runJobCommand({
    jobId: job.id,
    stage: 'git-config',
    command: 'git',
    args: ['config', 'user.name', 'ai-bug-fixer[bot]'],
    cwd: repoPath,
    env: gitEnv
  })

  await runJobCommand({
    jobId: job.id,
    stage: 'git-config',
    command: 'git',
    args: ['config', 'user.email', 'ai-bug-fixer@example.local'],
    cwd: repoPath,
    env: gitEnv
  })

  const packageManager = detectPackageManager(repoPath)

  logJob(job.id, 'package-manager', `Detected package manager: ${packageManager.name}`)

  await runJobCommand({
    jobId: job.id,
    stage: 'install',
    command: packageManager.name,
    args: packageManager.installCommand,
    cwd: repoPath,
    env: process.env
  })

  const codexArgs = [
    'exec',
    '--full-auto',
    '-o',
    codexReportPath
  ]

  for (const imagePath of imagePaths) {
    codexArgs.push('--image', imagePath)
  }

  const codexPrompt = buildCodexPrompt({
    issue,
    templateSections: validationResult.sections,
    attachmentText: textContent,
    imageCount: imagePaths.length
  })

  await runJobCommand({
    jobId: job.id,
    stage: 'codex',
    command: 'codex',
    args: codexArgs,
    cwd: repoPath,
    env: {
      ...process.env,
      OPENAI_API_KEY: '',
      CODEX_API_KEY: ''
    },
    stdin: codexPrompt
  })

  const statusResult = await runJobCommand({
    jobId: job.id,
    stage: 'git-status',
    command: 'git',
    args: ['status', '--porcelain'],
    cwd: repoPath,
    env: gitEnv
  })

  if (!statusResult.stdout.trim()) {
    throw new Error('Codex completed without producing code changes')
  }

  updateJob(job.id, {
    status: 'validating',
    heartbeat_at: now()
  })

  await runJobCommand({
    jobId: job.id,
    stage: 'lint',
    command: packageManager.name,
    args: [...packageManager.runCommand, 'lint'],
    cwd: repoPath,
    env: process.env
  })

  await runJobCommand({
    jobId: job.id,
    stage: 'build',
    command: packageManager.name,
    args: [...packageManager.runCommand, 'build'],
    cwd: repoPath,
    env: process.env
  })

  await runJobCommand({
    jobId: job.id,
    stage: 'git-add',
    command: 'git',
    args: ['add', '-A'],
    cwd: repoPath,
    env: gitEnv
  })

  await runJobCommand({
    jobId: job.id,
    stage: 'git-commit',
    command: 'git',
    args: ['commit', '--no-gpg-sign', '-m', `fix: ai fix issue #${issue.number}`],
    cwd: repoPath,
    env: gitEnv
  })

  await runJobCommand({
    jobId: job.id,
    stage: 'git-push',
    command: 'git',
    args: ['-c', 'credential.helper=', 'push', '--set-upstream', 'origin', branchName],
    cwd: repoPath,
    env: gitEnv
  })

  const codexReport = (() => {
    try {
      return readFileSync(codexReportPath, 'utf8')
    } catch {
      return ''
    }
  })()

  const pullRequest = await githubService.createDraftPullRequest({
    issueNumber: issue.number,
    title: `fix: issue #${issue.number} ${issue.title}`,
    body: buildPullRequestBody({
      codexReport,
      issueTitle: issue.title,
      issueNumber: issue.number,
      lintPassed: true,
      buildPassed: true
    }),
    head: branchName,
    base: defaultBranch
  })

  updateJob(job.id, {
    status: 'pr_created',
    pr_number: pullRequest.number,
    heartbeat_at: now()
  })

  logJob(job.id, 'pr', `Draft PR created: #${pullRequest.number}`)

  updateJob(job.id, {
    status: 'completed',
    finished_at: now(),
    heartbeat_at: now()
  })
}

async function runExecution(job) {
  try {
    await runRealExecution(job)
  } catch (error) {
    updateJob(job.id, {
      status: 'failed',
      error_message: error.message,
      heartbeat_at: now(),
      finished_at: now()
    })

    logJob(job.id, 'failure', error.message)

    await safelyCommentOnFailure({
      issueNumber: job.issue_number,
      body: `修复失败，原因如下：\n\n${error.message}`,
      jobId: job.id
    })
  }
}

export function createRunner({ intervalMs = DEFAULT_WORKER_INTERVAL_MS } = {}) {
  let timer = null
  let isProcessing = false

  return {
    recoverInterruptedJobs() {
      const interruptedJobs = getJobsByStatuses(['running', 'validating'])

      for (const job of interruptedJobs) {
        updateJob(job.id, {
          status: 'failed',
          error_message: 'worker restarted during execution',
          finished_at: now()
        })

        createJobLog({
          jobId: job.id,
          stage: 'recovery',
          message: 'Job marked failed during startup recovery'
        })
      }

      return interruptedJobs.length
    },

    async runNextJob() {
      if (isProcessing) {
        return false
      }

      const nextJob = getNextQueuedJob()

      if (!nextJob) {
        return false
      }

      isProcessing = true

      try {
        await runExecution(nextJob)
      } finally {
        isProcessing = false
      }

      return true
    },

    start() {
      if (timer) {
        return
      }

      this.recoverInterruptedJobs()
      void this.runNextJob()
      timer = setInterval(() => {
        void this.runNextJob()
      }, intervalMs)
    },

    stop() {
      if (!timer) {
        return
      }

      clearInterval(timer)
      timer = null
    }
  }
}
