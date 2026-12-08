import type { IncomingMessage, ServerResponse } from 'node:http'
import { createApp, ensureSeeded } from './app.js'
import { connect } from './db.js'

/**
 * Vercel entry point. Vercel's filesystem is read-only, so this path requires
 * DATABASE_URL to point at a real Postgres (Neon, Supabase, Vercel Postgres).
 * db.ts refuses to fall back to PGlite when it detects VERCEL.
 */
const app = createApp()
let ready: Promise<void> | null = null

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!ready) ready = connect().then(() => ensureSeeded())
  await ready

  // Depending on the rewrite, Vercel hands us /api/index, /api/... or /...
  // Express is mounted at /api, so normalise before handing it over.
  const url = req.url ?? '/api'
  if (url.startsWith('/api/index')) req.url = url.replace('/api/index', '/api')
  else if (!url.startsWith('/api')) req.url = `/api${url.startsWith('/') ? url : `/${url}`}`

  app(req as never, res as never)
}
