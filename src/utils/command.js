import { spawn } from 'node:child_process'

const HEARTBEAT_INTERVAL_MS = 5000
const OUTPUT_LIMIT = 8000

function appendWithLimit(currentValue, chunk) {
  const nextValue = `${currentValue}${chunk}`

  if (nextValue.length <= OUTPUT_LIMIT) {
    return nextValue
  }

  return nextValue.slice(-OUTPUT_LIMIT)
}

export function runCommand({
  command,
  args = [],
  cwd,
  env,
  stdin,
  onHeartbeat
}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: 'pipe'
    })

    let stdout = ''
    let stderr = ''
    let heartbeatTimer = null

    if (stdin) {
      child.stdin.write(stdin)
    }

    child.stdin.end()

    if (onHeartbeat) {
      heartbeatTimer = setInterval(() => {
        onHeartbeat()
      }, HEARTBEAT_INTERVAL_MS)
    }

    child.stdout.on('data', (chunk) => {
      stdout = appendWithLimit(stdout, String(chunk))
    })

    child.stderr.on('data', (chunk) => {
      stderr = appendWithLimit(stderr, String(chunk))
    })

    child.on('error', (error) => {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer)
      }

      reject(error)
    })

    child.on('close', (code) => {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer)
      }

      resolve({
        code: code ?? 1,
        stdout: stdout.trim(),
        stderr: stderr.trim()
      })
    })
  })
}
