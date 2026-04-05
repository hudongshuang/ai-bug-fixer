import { Hono } from 'hono'
import { createGitHubService } from '../services/github.js'
import { createOrchestrator } from '../services/orchestrator.js'

const githubRoutes = new Hono()
const githubService = createGitHubService()
const orchestrator = createOrchestrator()

githubRoutes.post('/', async (c) => {
  const rawBody = await c.req.raw.text()
  const signature = c.req.header('x-hub-signature-256') ?? ''

  if (!githubService.verifyWebhookSignature({ rawBody, signature })) {
    return c.json(
      {
        ok: false,
        message: 'invalid_github_signature'
      },
      401
    )
  }

  let payload

  try {
    payload = JSON.parse(rawBody)
  } catch {
    return c.json(
      {
        ok: false,
        message: 'invalid_json_payload'
      },
      400
    )
  }

  const result = await orchestrator.handleGithubWebhook({
    eventName: c.req.header('x-github-event') ?? '',
    deliveryId: c.req.header('x-github-delivery') ?? '',
    payload
  })

  return c.json({
    ok: true,
    status: result.status,
    jobId: result.jobId ?? null
  })
})

export { githubRoutes }
