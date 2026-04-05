import { serve } from '@hono/node-server'
import { fileURLToPath } from 'node:url'
import { Hono } from 'hono'
import { githubRoutes } from './routes/github.js'
import { initializeStorage } from './services/storage.js'
import { createRunner } from './services/runner.js'
import { getEnv } from './utils/env.js'

export function createApp() {
  initializeStorage()

  const app = new Hono()

  app.get('/', (c) => {
    return c.text('AI Bug Fixer MVP')
  })

  app.get('/health', (c) => {
    return c.json({ ok: true })
  })

  app.route('/webhooks/github', githubRoutes)

  return app
}

export function startServer() {
  const env = getEnv()
  const app = createApp()
  const runner = createRunner()

  runner.start()

  return serve(
    {
      fetch: app.fetch,
      port: env.PORT
    },
    (info) => {
      console.log(`Server is running on http://localhost:${info.port}`)
    }
  )
}

const currentFilePath = fileURLToPath(import.meta.url)

if (process.argv[1] === currentFilePath) {
  startServer()
}
