import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

const ENV_FILE_NAME = '.env.local'
const DEFAULT_PORT = 3033
const ALLOWED_KEYS = [
  'GITHUB_TOKEN',
  'GITHUB_WEBHOOK_SECRET',
  'REPO_CLONE_URL',
  'PORT'
]

let cachedEnv = null

function parseEnvFile(content) {
  const values = {}

  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim()

    if (!line || line.startsWith('#')) {
      continue
    }

    const separatorIndex = line.indexOf('=')

    if (separatorIndex === -1) {
      continue
    }

    const key = line.slice(0, separatorIndex).trim()
    let value = line.slice(separatorIndex + 1).trim()

    if (!ALLOWED_KEYS.includes(key)) {
      continue
    }

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }

    values[key] = value
  }

  return values
}

function readLocalEnvFile() {
  const envFilePath = path.resolve(process.cwd(), ENV_FILE_NAME)

  if (!existsSync(envFilePath)) {
    return {}
  }

  const content = readFileSync(envFilePath, 'utf8')

  return parseEnvFile(content)
}

export function getEnv() {
  if (cachedEnv) {
    return cachedEnv
  }

  const fileEnv = readLocalEnvFile()
  const mergedEnv = {}

  for (const key of ALLOWED_KEYS) {
    mergedEnv[key] = process.env[key] ?? fileEnv[key] ?? ''
  }

  const parsedPort = Number.parseInt(mergedEnv.PORT, 10)

  cachedEnv = {
    GITHUB_TOKEN: mergedEnv.GITHUB_TOKEN,
    GITHUB_WEBHOOK_SECRET: mergedEnv.GITHUB_WEBHOOK_SECRET,
    REPO_CLONE_URL: mergedEnv.REPO_CLONE_URL,
    PORT: Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : DEFAULT_PORT
  }

  return cachedEnv
}
