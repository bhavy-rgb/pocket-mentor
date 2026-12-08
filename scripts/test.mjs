/**
 * `npm test` — builds first (pretest), starts the compiled server, waits for
 * /api/health, runs the end-to-end suite against it, then stops the server.
 * Portable: no bash, no extra dependency.
 */
import { spawn } from 'node:child_process'

// Own port: never inherit PORT from the shell, it may already be taken.
const PORT = process.env.PM_TEST_PORT ?? '4010'
const base = `http://localhost:${PORT}`
let serverLog = ''

const server = spawn(process.execPath, ['dist/server/index.js'], {
  env: { ...process.env, PORT, NODE_ENV: 'test' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
server.stdout.on('data', (chunk) => {
  serverLog += chunk
})
server.stderr.on('data', (chunk) => {
  serverLog += chunk
})

async function waitForHealth() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(`${base}/api/health`)
      if (response.ok) return true
    } catch {
      /* not up yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  return false
}

function stopServer() {
  try {
    server.kill('SIGTERM')
  } catch {
    /* already gone */
  }
}

async function main() {
  const healthy = await waitForHealth()
  if (!healthy) {
    console.error('The API did not start. Server output:\n' + serverLog)
    stopServer()
    process.exit(1)
  }

  const e2e = spawn(process.execPath, ['scripts/e2e.mjs'], {
    env: { ...process.env, PM_BASE: base },
    stdio: 'inherit',
  })
  const code = await new Promise((resolve) => e2e.on('exit', resolve))

  if (code !== 0) console.error('\nServer output:\n' + serverLog)
  stopServer()
  process.exit(code ?? 1)
}

main()
