import path from 'node:path'
import fs from 'node:fs'

/**
 * One SQL dialect, two drivers.
 *
 *   DATABASE_URL set   -> node-postgres (Neon, Supabase, Render Postgres, local Docker)
 *   DATABASE_URL unset -> PGlite: real Postgres compiled to wasm, in-process,
 *                         persisted under server/data/pgdata. That keeps
 *                         `npm install && npm run dev` free of any setup.
 *
 * Both expose the same query(text, params) surface, so every statement below
 * is written once and runs identically in development and production.
 */
export interface Queryable {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }>
  exec(sql: string): Promise<void>
}

export type DbState = 'idle' | 'connecting' | 'ready' | 'error'

const CONNECT_TIMEOUT_MS = Number(process.env.PM_DB_TIMEOUT_MS ?? 15_000)

/**
 * Timestamps are stored as ISO-8601 text rather than timestamptz.
 * The API contract is ISO strings, and text sorts chronologically, so this
 * avoids driver-specific Date coercion differences between pg and PGlite.
 */
export const SCHEMA = `
create table if not exists users (
  id            text primary key,
  name          text not null,
  email         text not null unique,
  password_hash text not null,
  role          text not null,
  domain        text not null,
  headline      text not null default '',
  bio           text not null default '',
  years         integer not null default 0,
  company       text not null default '',
  avatar        text not null default 'mint',
  created_at    text not null
);

create table if not exists posts (
  id         text primary key,
  author_id  text not null references users(id) on delete cascade,
  title      text not null,
  body       text not null,
  domain     text not null,
  kind       text not null,
  tags       text[] not null default '{}',
  likes      text[] not null default '{}',
  created_at text not null
);
create index if not exists posts_created_idx on posts (created_at desc);
create index if not exists posts_domain_idx on posts (domain);
create index if not exists posts_author_idx on posts (author_id);

create table if not exists comments (
  id         text primary key,
  post_id    text not null references posts(id) on delete cascade,
  author_id  text not null references users(id) on delete cascade,
  body       text not null,
  created_at text not null
);
create index if not exists comments_post_idx on comments (post_id);

create table if not exists requests (
  id         text primary key,
  from_id    text not null references users(id) on delete cascade,
  to_id      text not null references users(id) on delete cascade,
  message    text not null,
  status     text not null default 'pending',
  created_at text not null,
  updated_at text not null
);
create index if not exists requests_to_idx on requests (to_id);
create index if not exists requests_from_idx on requests (from_id);

create table if not exists conversations (
  id         text primary key,
  members    text[] not null,
  created_at text not null,
  updated_at text not null
);
create index if not exists conversations_members_idx on conversations using gin (members);

create table if not exists messages (
  id              text primary key,
  conversation_id text not null references conversations(id) on delete cascade,
  sender_id       text not null references users(id) on delete cascade,
  body            text not null,
  read_by         text[] not null default '{}',
  created_at      text not null
);
create index if not exists messages_conversation_idx on messages (conversation_id, created_at);

create table if not exists follows (
  follower_id  text not null references users(id) on delete cascade,
  following_id text not null references users(id) on delete cascade,
  created_at   text not null,
  primary key (follower_id, following_id)
);

create table if not exists activities (
  id             text primary key,
  type           text not null,
  actor_id       text not null references users(id) on delete cascade,
  post_id        text references posts(id) on delete set null,
  target_user_id text references users(id) on delete set null,
  text           text not null,
  created_at     text not null
);
create index if not exists activities_created_idx on activities (created_at desc);
`

let pool: Queryable | null = null
let driverName = 'unset'
let state: DbState = 'idle'
let lastError: string | null = null

export function dbStatus(): { state: DbState; driver: string; error: string | null } {
  return { state, driver: driverName, error: lastError }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)),
      ms,
    )
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function pgliteDir(): string {
  const base = process.env.PM_DATA_DIR
    ? path.resolve(process.env.PM_DATA_DIR)
    : path.join(process.cwd(), 'server', 'data')
  const dir = path.join(base, 'pgdata')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export async function connect(): Promise<Queryable> {
  if (pool) return pool
  state = 'connecting'

  try {
    const url = process.env.DATABASE_URL
    if (url) {
      const { default: pg } = await import('pg')
      const needsSsl = /sslmode=require|neon\.tech|supabase\.co|render\.com/.test(url)
      const client = new pg.Pool({
        connectionString: url,
        max: Number(process.env.PM_POOL_MAX ?? 5),
        // Without this a wrong host or a blocked port hangs forever, which is
        // exactly what made the first Render deploy time out with no logs.
        connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
        idleTimeoutMillis: 30_000,
        ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
      })
      // Surface pool-level failures instead of an unhandled 'error' event.
      client.on('error', (error) => {
        lastError = error.message
        state = 'error'
        console.error('[db] pool error:', error.message)
      })
      pool = {
        query: (text, params) => client.query(text, params as unknown[]) as never,
        exec: async (sql) => {
          await client.query(sql)
        },
      }
      driverName = 'postgres'
    } else {
      if (process.env.VERCEL) {
        throw new Error(
          'DATABASE_URL is not set. Vercel gives the app a read-only filesystem, so the embedded ' +
            'database cannot be used there. Point DATABASE_URL at Postgres (Neon, Supabase or ' +
            'Vercel Postgres) and redeploy.',
        )
      }
      const isProduction =
        process.env.NODE_ENV === 'production' ||
        Boolean(process.env.RENDER) ||
        Boolean(process.env.VERCEL)
      if (isProduction && process.env.PM_ALLOW_EMBEDDED !== '1') {
        throw new Error(
          'DATABASE_URL is required in production. The embedded database needs roughly 900 MB of ' +
            'RAM and does not survive a redeploy, so a small instance is killed during startup. ' +
            'Set DATABASE_URL to Postgres (Render Postgres, Neon, Supabase), or set ' +
            'PM_ALLOW_EMBEDDED=1 to use the embedded database anyway.',
        )
      }
      const { PGlite } = await import('@electric-sql/pglite')
      const embedded = await withTimeout(PGlite.create(pgliteDir()), CONNECT_TIMEOUT_MS, 'Starting the embedded database')
      pool = {
        query: (text, params) => embedded.query(text, params as unknown[]) as never,
        exec: async (sql) => {
          await embedded.exec(sql)
        },
      }
      driverName = 'pglite'
    }

    await withTimeout(pool.exec(SCHEMA), CONNECT_TIMEOUT_MS, 'Creating the schema')
    state = 'ready'
    lastError = null
    return pool
  } catch (error) {
    // Leave the port open and the reason readable, so a failed deploy says why
    // instead of just timing out.
    pool = null
    state = 'error'
    lastError = error instanceof Error ? error.message : String(error)
    throw error
  }
}

export function driver(): string {
  return driverName
}

export function describeConnection(): string {
  if (driverName === 'postgres') {
    const host = (process.env.DATABASE_URL ?? '').replace(/\/\/[^@]*@/, '//').split('?')[0]
    return `postgres (${host.slice(0, 60)})`
  }
  if (driverName === 'pglite') return `pglite (${pgliteDir()})`
  return 'not connected'
}

/** Drop everything and rebuild the schema. Used by `npm run db:reset`. */
export async function resetSchema(): Promise<void> {
  const q = await connect()
  await q.exec(`
    drop table if exists activities, follows, messages, conversations, requests,
      comments, posts, users cascade;
  `)
  await q.exec(SCHEMA)
}
