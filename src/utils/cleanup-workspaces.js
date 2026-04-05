import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'

const workspacesDir = path.resolve(process.cwd(), 'workspaces')

if (!existsSync(workspacesDir)) {
  mkdirSync(workspacesDir, { recursive: true })
  process.exit(0)
}

for (const entry of readdirSync(workspacesDir)) {
  rmSync(path.join(workspacesDir, entry), { force: true, recursive: true })
}
