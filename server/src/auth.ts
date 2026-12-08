import crypto from 'node:crypto'

/**
 * The token signing key.
 *
 * Production must supply PM_SECRET (Render generates one from render.yaml,
 * Docker users pass it on the command line). Without it we refuse to start,
 * because a public fallback string would let anyone forge a token for any
 * user id. In development an ephemeral secret is generated per run, so
 * sessions simply end when the server restarts.
 */
function resolveSecret(): string {
  const provided = process.env.PM_SECRET?.trim()
  const isProduction = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL)

  if (provided && provided.length >= 16) return provided
  if (provided) {
    console.warn('[auth] PM_SECRET is shorter than 16 characters. Use `openssl rand -hex 32`.')
    return provided
  }
  if (isProduction) {
    throw new Error(
      'PM_SECRET is not set. Production needs a signing key: generate one with ' +
        '`openssl rand -hex 32` and set it in the environment.',
    )
  }
  console.warn(
    '[auth] PM_SECRET is not set, so an ephemeral key is used for this run. ' +
      'Everyone is signed out when the server restarts.',
  )
  return crypto.randomBytes(32).toString('hex')
}

const SECRET = resolveSecret()
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 30 // 30 days

/** scrypt hash, stored as "salt:key". */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex')
  const key = crypto.scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${key}`
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, key] = stored.split(':')
  if (!salt || !key) return false
  const expected = Buffer.from(key, 'hex')
  const actual = crypto.scryptSync(password, salt, 64)
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual)
}

function sign(data: string): string {
  return crypto.createHmac('sha256', SECRET).update(data).digest('base64url')
}

/** Minimal HS256 JWT, no extra dependency needed. */
export function signToken(userId: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(
    JSON.stringify({ sub: userId, iat: Date.now(), exp: Date.now() + TOKEN_TTL_MS }),
  ).toString('base64url')
  return `${header}.${payload}.${sign(`${header}.${payload}`)}`
}

export function verifyToken(token: string): string | null {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [header, payload, signature] = parts
  const expected = sign(`${header}.${payload}`)
  const a = Buffer.from(signature)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string
      exp?: number
    }
    if (!parsed.sub) return null
    if (parsed.exp && Date.now() > parsed.exp) return null
    return parsed.sub
  } catch {
    return null
  }
}
