import { connect, describeConnection, driver } from './db.js'
import { createApp, ensureSeeded } from './app.js'

const PORT = Number(process.env.PORT ?? 4000)

async function main() {
  await connect()
  await ensureSeeded()
  const app = createApp()
  app.listen(PORT, () => {
    console.log(`Pocket Mentor API listening on http://localhost:${PORT}`)
    console.log(`Database: ${driver()} — ${describeConnection()}`)
  })
}

main().catch((error) => {
  console.error('[api] failed to start:', error)
  process.exit(1)
})
