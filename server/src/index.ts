import { connect, describeConnection, driver } from './db.js'
import { createApp, ensureSeeded } from './app.js'

const PORT = Number(process.env.PORT ?? 4000)

/**
 * A host waits about fifteen minutes for a health check before it gives up on
 * a deploy, and until then all it can report is "no open ports detected" —
 * the data layer failing to come up looks exactly like the server never
 * starting. Give startup a budget instead, so the reason lands in the log
 * within a minute.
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
    '[api] DATABASE_URL is not set, so the embedded PGlite database was used. PGlite keeps a ' +
      'whole Postgres instance in WebAssembly and needs roughly 900 MB of RAM to start; on a ' +
      '512 MB instance (Render free) it is killed during startup, before the server ever binds ' +
      'a port. Set DATABASE_URL to a Postgres server — Render Postgres, Neon or Supabase — or ' +
      'run the container with more memory.',
  )
}

async function main() {
  await within(connect(), 'Database connection')
  await within(ensureSeeded(), 'Seeding the demo dataset')
  const app = createApp()
  app.listen(PORT, () => {
    console.log(`Pocket Mentor API listening on http://localhost:${PORT}`)
    console.log(`Database: ${driver()} — ${describeConnection()}`)
  })
}

main().catch((error) => {
  console.error('[api] failed to start:', error)
  explainFailure()
  process.exit(1)
})
