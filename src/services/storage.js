import { mkdirSync } from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'

const DATA_DIR = path.resolve(process.cwd(), 'data')
const WORKSPACES_DIR = path.resolve(process.cwd(), 'workspaces')
const DB_PATH = path.join(DATA_DIR, 'app.db')

let database = null
const TERMINAL_STATUSES = ['completed', 'failed', 'rejected']

function ensureDirectories() {
  mkdirSync(DATA_DIR, { recursive: true })
  mkdirSync(WORKSPACES_DIR, { recursive: true })
}

function createTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      github_delivery_id TEXT,
      issue_number INTEGER,
      label_name TEXT,
      status TEXT,
      branch_name TEXT,
      pr_number INTEGER,
      workspace_path TEXT,
      summary TEXT,
      error_message TEXT,
      heartbeat_at TEXT,
      started_at TEXT,
      finished_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS job_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER,
      stage TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (job_id) REFERENCES jobs (id)
    );
  `)
}

function buildSetClause(fields) {
  const entries = Object.entries(fields).filter(([, value]) => value !== undefined)

  return {
    values: entries.map(([, value]) => value),
    clause: entries.map(([key]) => `${key} = ?`).join(', ')
  }
}

export function initializeStorage() {
  if (database) {
    return database
  }

  ensureDirectories()

  database = new Database(DB_PATH)
  createTables(database)

  return database
}

export function getDatabase() {
  return initializeStorage()
}

export function createJob({
  githubDeliveryId = null,
  issueNumber = null,
  labelName = null,
  status = null,
  branchName = null,
  prNumber = null,
  workspacePath = null,
  summary = null,
  errorMessage = null,
  heartbeatAt = null,
  startedAt = null,
  finishedAt = null
} = {}) {
  const db = getDatabase()
  const statement = db.prepare(`
    INSERT INTO jobs (
      github_delivery_id,
      issue_number,
      label_name,
      status,
      branch_name,
      pr_number,
      workspace_path,
      summary,
      error_message,
      heartbeat_at,
      started_at,
      finished_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const result = statement.run(
    githubDeliveryId,
    issueNumber,
    labelName,
    status,
    branchName,
    prNumber,
    workspacePath,
    summary,
    errorMessage,
    heartbeatAt,
    startedAt,
    finishedAt
  )

  return result.lastInsertRowid
}

export function createJobLog({ jobId = null, stage, message }) {
  const db = getDatabase()
  const statement = db.prepare(`
    INSERT INTO job_logs (job_id, stage, message)
    VALUES (?, ?, ?)
  `)

  const result = statement.run(jobId, stage, message)

  return result.lastInsertRowid
}

export function findJobByGitHubDeliveryId(githubDeliveryId) {
  if (!githubDeliveryId) {
    return null
  }

  const db = getDatabase()
  const statement = db.prepare(`
    SELECT *
    FROM jobs
    WHERE github_delivery_id = ?
    ORDER BY id DESC
    LIMIT 1
  `)

  return statement.get(githubDeliveryId) ?? null
}

export function findActiveJobByIssueNumber(issueNumber) {
  const db = getDatabase()
  const statement = db.prepare(`
    SELECT *
    FROM jobs
    WHERE issue_number = ?
      AND status NOT IN (${TERMINAL_STATUSES.map(() => '?').join(', ')})
    ORDER BY id DESC
    LIMIT 1
  `)

  return statement.get(issueNumber, ...TERMINAL_STATUSES) ?? null
}

export function findLatestJobByIssueNumber(issueNumber) {
  const db = getDatabase()
  const statement = db.prepare(`
    SELECT *
    FROM jobs
    WHERE issue_number = ?
    ORDER BY created_at DESC, id DESC
    LIMIT 1
  `)

  return statement.get(issueNumber) ?? null
}

export function updateJob(jobId, fields) {
  const db = getDatabase()
  const nextFields = {
    ...fields,
    updated_at: new Date().toISOString()
  }
  const { clause, values } = buildSetClause(nextFields)

  if (!clause) {
    return
  }

  const statement = db.prepare(`
    UPDATE jobs
    SET ${clause}
    WHERE id = ?
  `)

  statement.run(...values, jobId)
}

export function getNextQueuedJob() {
  const db = getDatabase()
  const statement = db.prepare(`
    SELECT *
    FROM jobs
    WHERE status = 'queued'
    ORDER BY created_at ASC, id ASC
    LIMIT 1
  `)

  return statement.get() ?? null
}

export function getJobsByStatuses(statuses) {
  if (!statuses.length) {
    return []
  }

  const db = getDatabase()
  const statement = db.prepare(`
    SELECT *
    FROM jobs
    WHERE status IN (${statuses.map(() => '?').join(', ')})
    ORDER BY created_at ASC, id ASC
  `)

  return statement.all(...statuses)
}

export function getStoragePaths() {
  return {
    dataDir: DATA_DIR,
    workspacesDir: WORKSPACES_DIR,
    dbPath: DB_PATH
  }
}
