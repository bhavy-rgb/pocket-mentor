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

let cached: Queryable | null = null
let driverName = 'unset'

function pgliteDir(): string {
  const base = process.env.PM_DATA_DIR
    ? path.resolve(process.env.PM_DATA_DIR)
    : path.join(process.cwd(), 'server', 'data')
  const dir = path.join(base, 'pgdata')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export async function connect(): Promise<Queryable> {
  if (cached) return cached

  const url = process.env.DATABASE_URL
  if (url) {
    const { default: pg } = await import('pg')
    const needsSsl = /sslmode=require|neon\.tech|supabase\.co|render\.com/.test(url)
    const pool = new pg.Pool({
      connectionString: url,
      max: Number(process.env.PM_POOL_MAX ?? 5),
      ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    })
    cached = {
      query: (text, params) => pool.query(text, params as unknown[]) as never,
      exec: async (sql) => {
        await pool.query(sql)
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
    const { PGlite } = await import('@electric-sql/pglite')
    const pglite = await PGlite.create(pgliteDir())
    cached = {
      query: (text, params) => pglite.query(text, params as unknown[]) as never,
      exec: async (sql) => {
        await pglite.exec(sql)
      },
    }
    driverName = 'pglite'
  }

  await cached.exec(SCHEMA)
  return cached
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
