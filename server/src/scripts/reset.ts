/**
 * Drops every table, rebuilds the schema and reseeds the five demo people.
 *   npm run db:reset
 */
import { connect, describeConnection, resetSchema } from '../db.js'
import { seedDatabase } from '../seed.js'

async function main() {
  await connect()
  await resetSchema()
  await seedDatabase()
  console.log(`Database reset: ${describeConnection()}`)
  process.exit(0)
}

main().catch((error) => {
  console.error('Reset failed:', error)
  process.exit(1)
})
