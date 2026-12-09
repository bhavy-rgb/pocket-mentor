import { connect, describeConnection, driver } from './db.js'
import { createApp, ensureSeeded } from './app.js'

const PORT = Number(process.env.PORT ?? 4000)

/**
 * A host decides a deploy is alive by finding an open port. If the process
 * blocks on the database first, a slow or broken data layer is indistinguish-
 * able from a server that never started, and all the platform can report is
 * "no open ports detected".
 *
 * So: bind the port immediately, then bring the database up behind it. The
 * port is always there, /api/health reports the real state, and a failure is
 * printed with its reason instead of being swallowed.
 */
const app = createApp()
const server = app.listen(PORT, () => {
  console.log(`Pocket Mentor API listening on http://localhost:${PORT}`)
  // Start the database only once the port is actually bound, so the log reads
  // in the order things happened.
  void init()
})

/**
 * Startup still gets a budget: a host waits about fifteen minutes before it
 * gives up, so fail within a minute with an explanation instead.
 */
const CONNECT_TIMEOUT_MS = Number(process.env.PM_CONNECT_TIMEOUT_MS ?? 60_000)

async function within<T>(work: Promise<T>, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const expiry = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} did not finish within ${CONNECT_TIMEOUT_MS / 1000}s`)),
      CONNECT_TIMEOUT_MS,
    )
  })
  try {
    return await Promise.race([work, expiry])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** Points at the usual suspect, so a failed deploy says what to change. */
function explainFailure(): void {
  if (process.env.DATABASE_URL) {
    console.error(
      '[api] DATABASE_URL is set: check that the Postgres instance is running and that this ' +
        'service can reach it (same Render region for the internal URL).',
    )
    return
  }
  console.error(
    '[api] DATABASE_URL is not set, and the embedded PGlite database would be used. PGlite keeps a ' +
      'whole Postgres instance in WebAssembly and needs roughly 900 MB of RAM to start; on a ' +
      '512 MB instance (Render free) it is killed during startup, before the server ever binds ' +
      'a port. Set DATABASE_URL to a Postgres server — Render Postgres, Neon or Supabase — or ' +
      'run the container with more memory.',
  )
}

async function init() {
  try {
    await within(connect(), 'Database connection')
    await within(ensureSeeded(), 'Seeding the demo dataset')
    console.log(`Database ready: ${driver()} — ${describeConnection()}`)
  } catch (error) {
    console.error('[api] failed to start:', error instanceof Error ? error.message : error)
    explainFailure()
    // Give a health probe one last chance to read the reason, then exit so the
    // deploy fails loudly instead of serving 503s forever.
    setTimeout(() => {
      server.close(() => process.exit(1))
    }, 3_000)
  }
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0))
  })
}
