import { existsSync } from 'node:fs'
import path from 'node:path'

function hasFile(repoPath, fileName) {
  return existsSync(path.join(repoPath, fileName))
}

export function detectPackageManager(repoPath) {
  if (hasFile(repoPath, 'pnpm-lock.yaml')) {
    return {
      name: 'pnpm',
      installCommand: ['install', '--frozen-lockfile'],
      runCommand: ['run']
    }
  }

  if (hasFile(repoPath, 'yarn.lock')) {
    return {
      name: 'yarn',
      installCommand: ['install', '--frozen-lockfile'],
      runCommand: ['run']
    }
  }

  return {
    name: 'npm',
    installCommand: ['install'],
    runCommand: ['run']
  }
}
