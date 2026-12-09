import express, { type Request, type Response, type NextFunction } from 'express'
import cors from 'cors'
import path from 'node:path'
import fs from 'node:fs'
import { authRouter } from './routes/auth.js'
import { usersRouter } from './routes/users.js'
import { postsRouter } from './routes/posts.js'
import { requestsRouter } from './routes/requests.js'
import { dmRouter } from './routes/dm.js'
import { activityRouter } from './routes/activity.js'
import { notificationsRouter } from './routes/notifications.js'
import { connect, dbStatus, describeConnection } from './db.js'
import { countUsers, stats } from './repo.js'
import { DOMAINS, DOMAIN_LABEL } from './types.js'
import { seedDatabase } from './seed.js'

/** Seeds the five demo people the first time the database is empty. */
export async function ensureSeeded(): Promise<void> {
  const users = await countUsers()
  if (users === 0) {
    await seedDatabase()
    console.log('[db] seeded the demo dataset')
  }
}

export function createApp() {
  const app = express()

  const isProduction = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL)
  const allowed = (process.env.PM_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  // With an allowlist, only those origins get CORS headers. Without one,
  // production refuses cross-origin calls (the client is served from this
  // same origin anyway) while development stays open.
  app.use(cors(allowed.length ? { origin: allowed } : { origin: !isProduction }))
  if (isProduction) app.set('trust proxy', 1)
  app.use(express.json({ limit: '256kb' }))

  // Honest health: the port is always open, so this reports whether the
  // database behind it is actually usable, and why not when it is not.
  app.get('/api/health', async (_req, res) => {
    const status = dbStatus()
    if (status.state !== 'ready') {
      return res.status(503).json({
        ok: false,
        service: 'pocket-mentor-api',
        database: status.driver,
        state: status.state,
        error: status.error,
        uptime: Math.round(process.uptime()),
      })
    }
    try {
      const totals = await stats()
      res.json({
        ok: true,
        service: 'pocket-mentor-api',
        database: status.driver,
        connection: describeConnection(),
        members: totals.totals.members,
        posts: totals.totals.posts,
        uptime: Math.round(process.uptime()),
      })
    } catch (error) {
      res.status(503).json({
        ok: false,
        service: 'pocket-mentor-api',
        database: status.driver,
        state: 'error',
        error: error instanceof Error ? error.message : String(error),
        uptime: Math.round(process.uptime()),
      })
    }
  })

  app.get('/api/meta', (_req, res) => {
    res.json({
      domains: DOMAINS.map((domain) => ({ id: domain, label: DOMAIN_LABEL[domain] })),
      kinds: [
        { id: 'experience', label: 'Experience' },
        { id: 'question', label: 'Question' },
        { id: 'resource', label: 'Notes / resource' },
      ],
    })
  })

  app.use('/api/auth', authRouter)
  app.use('/api/users', usersRouter)
  app.use('/api/posts', postsRouter)
  app.use('/api/requests', requestsRouter)
  app.use('/api/dm', dmRouter)
  app.use('/api/activity', activityRouter)
  app.use('/api/notifications', notificationsRouter)

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Unknown API route.' })
  })

  // In production the same server serves the built client.
  const webDir = path.join(process.cwd(), 'dist', 'web')
  if (fs.existsSync(webDir)) {
    app.use(express.static(webDir))
    app.get('*', (_req, res) => {
      res.sendFile(path.join(webDir, 'index.html'))
    })
  }

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[api] unhandled error:', err.message)
    res.status(500).json({ error: 'Something went wrong on our side. Please try again.' })
  })

  return app
}

export { connect }
