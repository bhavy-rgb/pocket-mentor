import { connect } from './db.js'
import { nowISO, uid } from './util.js'
import type {
  ActivityType,
  Author,
  DecoratedComment,
  DecoratedPost,
  Domain,
  PostKind,
  PublicUser,
  RequestStatus,
  Role,
} from './types.js'

type Row = Record<string, any>

const num = (value: unknown): number => Number(value ?? 0)

/** The one place a post is selected, so every endpoint returns the same shape. */
const POST_SELECT = `
  select p.id, p.author_id, p.title, p.body, p.domain, p.kind, p.tags, p.created_at,
         (select count(*)::int from comments c where c.post_id = p.id) as comment_count,
         coalesce(array_length(p.likes, 1), 0) as like_count,
         coalesce($1::text = any(p.likes), false) as liked,
         u.name as a_name, u.avatar as a_avatar, u.role as a_role, u.domain as a_domain,
         u.headline as a_headline, u.years as a_years, u.company as a_company
  from posts p
  left join users u on u.id = p.author_id
`

function mapAuthor(row: Row): Author | null {
  if (!row.a_name) return null
  return {
    id: row.author_id,
    name: row.a_name,
    avatar: row.a_avatar,
    role: row.a_role,
    domain: row.a_domain,
    headline: row.a_headline,
    years: num(row.a_years),
    company: row.a_company,
  }
}

function mapPost(row: Row): DecoratedPost {
  return {
    id: row.id,
    authorId: row.author_id,
    title: row.title,
    body: row.body,
    domain: row.domain as Domain,
    kind: row.kind as PostKind,
    tags: row.tags ?? [],
    likes: [],
    createdAt: row.created_at,
    likeCount: num(row.like_count),
    liked: Boolean(row.liked),
    commentCount: num(row.comment_count),
    author: mapAuthor(row),
  }
}

export function authorSummary(user: Row): Author {
  return {
    id: user.id,
    name: user.name,
    avatar: user.avatar,
    role: user.role,
    domain: user.domain,
    headline: user.headline,
    years: num(user.years),
    company: user.company,
  }
}

const USER_SELECT = `
  select u.*,
         (select count(*)::int from follows f where f.following_id = u.id) as followers,
         (select count(*)::int from follows f where f.follower_id = u.id) as following,
         (select count(*)::int from posts p where p.author_id = u.id) as post_count,
         coalesce(exists(
           select 1 from follows f where f.follower_id = $1::text and f.following_id = u.id
         ), false) as is_following
  from users u
`

function mapUser(row: Row, viewerId?: string): PublicUser {
  const base: PublicUser = {
    id: row.id,
    name: row.name,
    role: row.role as Role,
    domain: row.domain as Domain,
    headline: row.headline,
    bio: row.bio,
    years: num(row.years),
    company: row.company,
    avatar: row.avatar,
    createdAt: row.created_at,
    followers: num(row.followers),
    following: num(row.following),
    postCount: num(row.post_count),
    isFollowing: Boolean(row.is_following),
  }
  if (viewerId && viewerId === row.id) base.email = row.email
  return base
}

/* ------------------------------------------------------------------ users */

export async function userExists(id: string): Promise<boolean> {
  const q = await connect()
  const { rows } = await q.query('select 1 from users where id = $1', [id])
  return rows.length > 0
}

export async function findUserByEmail(email: string) {
  const q = await connect()
  const { rows } = await q.query<Row>('select * from users where lower(email) = lower($1)', [email])
  return rows[0] ?? null
}

export async function findUserRaw(id: string) {
  const q = await connect()
  const { rows } = await q.query<Row>('select * from users where id = $1', [id])
  return rows[0] ?? null
}

export async function createUser(input: {
  name: string
  email: string
  passwordHash: string
  role: Role
  domain: Domain
  headline: string
  years: number
  company: string
  avatar: string
}): Promise<PublicUser> {
  const q = await connect()
  const id = uid()
  await q.query(
    `insert into users (id, name, email, password_hash, role, domain, headline, bio, years, company, avatar, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,'',$8,$9,$10,$11)`,
    [
      id,
      input.name,
      input.email,
      input.passwordHash,
      input.role,
      input.domain,
      input.headline,
      input.years,
      input.company,
      input.avatar,
      nowISO(),
    ],
  )
  const user = await getUser(id, id)
  return user!
}

export async function getUser(id: string, viewerId?: string) {
  const q = await connect()
  const { rows } = await q.query<Row>(`${USER_SELECT} where u.id = $2`, [viewerId ?? null, id])
  if (!rows[0]) return null
  return mapUser(rows[0], viewerId)
}

export async function updateUser(
  id: string,
  patch: {
    name?: string
    headline?: string
    bio?: string
    company?: string
    domain?: Domain
    role?: Role
    years?: number
  },
) {
  const q = await connect()
  const sets: string[] = []
  const params: unknown[] = [id]
  const add = (column: string, value: unknown) => {
    params.push(value)
    sets.push(`${column} = $${params.length}`)
  }
  if (patch.name !== undefined) add('name', patch.name)
  if (patch.headline !== undefined) add('headline', patch.headline)
  if (patch.bio !== undefined) add('bio', patch.bio)
  if (patch.company !== undefined) add('company', patch.company)
  if (patch.domain !== undefined) add('domain', patch.domain)
  if (patch.role !== undefined) add('role', patch.role)
  if (patch.years !== undefined) add('years', patch.years)
  if (sets.length) await q.query(`update users set ${sets.join(', ')} where id = $1`, params)
  return getUser(id, id)
}

export async function listUsers(options: {
  role?: Role
  domain?: Domain
  search?: string
  limit?: number
  viewerId?: string
}) {
  const q = await connect()
  const where: string[] = []
  const params: unknown[] = [options.viewerId ?? null]
  if (options.role) {
    params.push(options.role)
    where.push(`u.role = $${params.length}`)
  }
  if (options.domain) {
    params.push(options.domain)
    where.push(`u.domain = $${params.length}`)
  }
  if (options.search) {
    params.push(`%${options.search}%`)
    where.push(`(u.name || ' ' || u.headline || ' ' || u.company || ' ' || u.domain) ilike $${params.length}`)
  }
  if (options.viewerId) {
    params.push(options.viewerId)
    where.push(`u.id <> $${params.length}`)
  }
  params.push(Math.min(options.limit ?? 60, 100))
  const sql = `${USER_SELECT}
    ${where.length ? `where ${where.join(' and ')}` : ''}
    order by followers desc, u.years desc, u.name
    limit $${params.length}`
  const { rows } = await q.query<Row>(sql, params)
  return rows.map((row) => mapUser(row, options.viewerId))
}

export async function suggestedMentors(viewerId?: string) {
  const q = await connect()
  const { rows } = await q.query<Row>(
    `${USER_SELECT}
     where u.role = 'senior'
       and ($2::text is null or u.id <> $2)
       and not exists (
         select 1 from follows f where f.follower_id = $1::text and f.following_id = u.id
       )
     order by followers desc, u.years desc
     limit 4`,
    [viewerId ?? null, viewerId ?? null],
  )
  return rows.map((row) => mapUser(row, viewerId))
}

export async function toggleFollow(viewerId: string, targetId: string) {
  const q = await connect()
  const { rows } = await q.query(
    'select 1 from follows where follower_id = $1 and following_id = $2',
    [viewerId, targetId],
  )
  if (rows.length) {
    await q.query('delete from follows where follower_id = $1 and following_id = $2', [
      viewerId,
      targetId,
    ])
  } else {
    await q.query(
      'insert into follows (follower_id, following_id, created_at) values ($1,$2,$3)',
      [viewerId, targetId, nowISO()],
    )
  }
  const { rows: countRows } = await q.query<{ count: number }>(
    'select count(*)::int as count from follows where following_id = $1',
    [targetId],
  )
  return { following: rows.length === 0, followers: num(countRows[0]?.count) }
}

/* ------------------------------------------------------------------ posts */

export async function listPosts(options: {
  domain?: Domain
  kind?: PostKind
  authorId?: string
  search?: string
  sort?: 'recent' | 'top' | 'discussed'
  limit?: number
  offset?: number
  viewerId?: string
}) {
  const q = await connect()
  const where: string[] = []
  const params: unknown[] = [options.viewerId ?? null]
  if (options.domain) {
    params.push(options.domain)
    where.push(`p.domain = $${params.length}`)
  }
  if (options.kind) {
    params.push(options.kind)
    where.push(`p.kind = $${params.length}`)
  }
  if (options.authorId) {
    params.push(options.authorId)
    where.push(`p.author_id = $${params.length}`)
  }
  if (options.search) {
    params.push(`%${options.search}%`)
    where.push(
      `(p.title || ' ' || p.body || ' ' || array_to_string(p.tags, ' ')) ilike $${params.length}`,
    )
  }
  const order =
    options.sort === 'top'
      ? 'like_count desc, p.created_at desc'
      : options.sort === 'discussed'
        ? 'comment_count desc, p.created_at desc'
        : 'p.created_at desc'
  params.push(Math.min(options.limit ?? 50, 100))
  const limitParam = params.length
  params.push(Math.max(options.offset ?? 0, 0))
  const sql = `${POST_SELECT}
    ${where.length ? `where ${where.join(' and ')}` : ''}
    order by ${order}
    limit $${limitParam} offset $${params.length}`
  const { rows } = await q.query<Row>(sql, params)
  return rows.map(mapPost)
}

export async function getPost(id: string, viewerId?: string) {
  const q = await connect()
  const { rows } = await q.query<Row>(`${POST_SELECT} where p.id = $2`, [viewerId ?? null, id])
  return rows[0] ? mapPost(rows[0]) : null
}

export async function createPost(input: {
  authorId: string
  title: string
  body: string
  domain: Domain
  kind: PostKind
  tags: string[]
}) {
  const q = await connect()
  const id = uid()
  await q.query(
    `insert into posts (id, author_id, title, body, domain, kind, tags, likes, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,'{}',$8)`,
    [id, input.authorId, input.title, input.body, input.domain, input.kind, input.tags, nowISO()],
  )
  return getPost(id, input.authorId)
}

export async function deletePost(id: string, authorId: string) {
  const q = await connect()
  const { rows } = await q.query<{ author_id: string }>('select author_id from posts where id = $1', [
    id,
  ])
  if (!rows[0]) return 'missing' as const
  if (rows[0].author_id !== authorId) return 'forbidden' as const
  await q.query('delete from posts where id = $1', [id])
  return 'deleted' as const
}

export async function toggleLike(postId: string, userId: string) {
  const q = await connect()
  const { rows } = await q.query<{ likes: string[] }>(
    `update posts
       set likes = case when $2 = any(likes) then array_remove(likes, $2) else array_append(likes, $2) end
     where id = $1
     returning likes`,
    [postId, userId],
  )
  if (!rows[0]) return null
  const likes = rows[0].likes ?? []
  return { liked: likes.includes(userId), likeCount: likes.length }
}

/* --------------------------------------------------------------- comments */

function mapComment(row: Row): DecoratedComment {
  return {
    id: row.id,
    postId: row.post_id,
    authorId: row.author_id,
    body: row.body,
    createdAt: row.created_at,
    author: mapAuthor(row),
  }
}

const COMMENT_SELECT = `
  select c.id, c.post_id, c.author_id, c.body, c.created_at,
         u.name as a_name, u.avatar as a_avatar, u.role as a_role, u.domain as a_domain,
         u.headline as a_headline, u.years as a_years, u.company as a_company
  from comments c
  left join users u on u.id = c.author_id
`

export async function listComments(postId: string) {
  const q = await connect()
  const { rows } = await q.query<Row>(
    `${COMMENT_SELECT} where c.post_id = $1 order by c.created_at asc`,
    [postId],
  )
  return rows.map(mapComment)
}

export async function createComment(postId: string, authorId: string, body: string) {
  const q = await connect()
  const id = uid()
  await q.query(
    'insert into comments (id, post_id, author_id, body, created_at) values ($1,$2,$3,$4,$5)',
    [id, postId, authorId, body, nowISO()],
  )
  const { rows } = await q.query<Row>(`${COMMENT_SELECT} where c.id = $1`, [id])
  return rows[0] ? mapComment(rows[0]) : null
}

/* --------------------------------------------------------------- requests */

function mapRequest(row: Row) {
  return {
    id: row.id,
    fromId: row.from_id,
    toId: row.to_id,
    message: row.message,
    status: row.status as RequestStatus,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    from: row.f_name
      ? {
          id: row.from_id,
          name: row.f_name,
          avatar: row.f_avatar,
          role: row.f_role,
          domain: row.f_domain,
          headline: row.f_headline,
          years: num(row.f_years),
          company: row.f_company,
        }
      : null,
    to: row.t_name
      ? {
          id: row.to_id,
          name: row.t_name,
          avatar: row.t_avatar,
          role: row.t_role,
          domain: row.t_domain,
          headline: row.t_headline,
          years: num(row.t_years),
          company: row.t_company,
        }
      : null,
  }
}

const REQUEST_SELECT = `
  select r.*,
         f.name as f_name, f.avatar as f_avatar, f.role as f_role, f.domain as f_domain,
         f.headline as f_headline, f.years as f_years, f.company as f_company,
         t.name as t_name, t.avatar as t_avatar, t.role as t_role, t.domain as t_domain,
         t.headline as t_headline, t.years as t_years, t.company as t_company
  from requests r
  join users f on f.id = r.from_id
  join users t on t.id = r.to_id
`

export async function findExistingRequest(fromId: string, toId: string) {
  const q = await connect()
  const { rows } = await q.query<{ id: string; status: RequestStatus }>(
    `select id, status from requests
      where from_id = $1 and to_id = $2 and status <> 'declined'
      order by created_at desc limit 1`,
    [fromId, toId],
  )
  return rows[0] ?? null
}

export async function createRequest(fromId: string, toId: string, message: string) {
  const q = await connect()
  const id = uid()
  const at = nowISO()
  await q.query(
    `insert into requests (id, from_id, to_id, message, status, created_at, updated_at)
     values ($1,$2,$3,$4,'pending',$5,$5)`,
    [id, fromId, toId, message, at],
  )
  const { rows } = await q.query<Row>(`${REQUEST_SELECT} where r.id = $1`, [id])
  return rows[0] ? mapRequest(rows[0]) : null
}

export async function listRequests(userId: string, box: 'incoming' | 'outgoing') {
  const q = await connect()
  const column = box === 'outgoing' ? 'r.from_id' : 'r.to_id'
  const { rows } = await q.query<Row>(
    `${REQUEST_SELECT} where ${column} = $1 order by r.created_at desc`,
    [userId],
  )
  return rows.map(mapRequest)
}

export async function findRequest(id: string) {
  const q = await connect()
  const { rows } = await q.query<Row>(`${REQUEST_SELECT} where r.id = $1`, [id])
  return rows[0] ? mapRequest(rows[0]) : null
}

export async function setRequestStatus(id: string, status: RequestStatus) {
  const q = await connect()
  await q.query('update requests set status = $2, updated_at = $3 where id = $1', [
    id,
    status,
    nowISO(),
  ])
  return findRequest(id)
}

/* ------------------------------------------------------------ conversations */

export async function findConversationBetween(a: string, b: string) {
  const q = await connect()
  const { rows } = await q.query<{ id: string }>(
    `select id from conversations
      where members @> array[$1,$2]::text[] and array_length(members, 1) = 2
      limit 1`,
    [a, b],
  )
  return rows[0] ?? null
}

export async function createConversation(a: string, b: string) {
  const q = await connect()
  const id = uid()
  const at = nowISO()
  await q.query('insert into conversations (id, members, created_at, updated_at) values ($1,$2,$3,$3)', [
    id,
    [a, b],
    at,
  ])
  return { id }
}

export async function openConversation(userId: string, peerId: string) {
  const existing = await findConversationBetween(userId, peerId)
  if (existing) return existing
  return createConversation(userId, peerId)
}

export async function getConversation(id: string) {
  const q = await connect()
  const { rows } = await q.query<{ id: string; members: string[]; updated_at: string }>(
    'select id, members, updated_at from conversations where id = $1',
    [id],
  )
  return rows[0] ?? null
}

export async function listConversations(userId: string) {
  const q = await connect()
  const { rows } = await q.query<Row>(
    `select c.id, c.members, c.updated_at,
            (select body from messages m where m.conversation_id = c.id order by m.created_at desc limit 1) as last_body,
            (select sender_id from messages m where m.conversation_id = c.id order by m.created_at desc limit 1) as last_sender,
            (select created_at from messages m where m.conversation_id = c.id order by m.created_at desc limit 1) as last_at,
            (select count(*)::int from messages m
              where m.conversation_id = c.id and m.sender_id <> $1
                and not ($1 = any(m.read_by))) as unread
     from conversations c
     where $1 = any(c.members)
     order by coalesce(
       (select max(created_at) from messages m where m.conversation_id = c.id),
       c.updated_at
     ) desc`,
    [userId],
  )

  const peerIds = rows
    .map((row) => (row.members as string[]).find((member) => member !== userId))
    .filter((value): value is string => Boolean(value))
  const peers = peerIds.length
    ? (
        await q.query<Row>(
          `select id, name, avatar, role, domain, headline, years, company from users where id = any($1::text[])`,
          [peerIds],
        )
      ).rows
    : []
  const byId = new Map(peers.map((peer) => [peer.id, authorSummary(peer)]))

  return rows.map((row) => {
    const peerId = (row.members as string[]).find((member) => member !== userId)
    return {
      id: row.id,
      peer: peerId ? (byId.get(peerId) ?? null) : null,
      lastMessage: row.last_body
        ? { body: row.last_body, senderId: row.last_sender, createdAt: row.last_at }
        : null,
      unread: num(row.unread),
      updatedAt: row.last_at ?? row.updated_at,
    }
  })
}

/* ----------------------------------------------------------------- messages */

const MESSAGE_SELECT = `
  select m.id, m.conversation_id, m.sender_id, m.body, m.created_at,
         u.name as a_name, u.avatar as a_avatar, u.role as a_role, u.domain as a_domain,
         u.headline as a_headline, u.years as a_years, u.company as a_company
  from messages m
  left join users u on u.id = m.sender_id
`

function mapMessage(row: Row, viewerId: string) {
  return {
    id: row.id,
    body: row.body,
    senderId: row.sender_id,
    createdAt: row.created_at,
    mine: row.sender_id === viewerId,
    sender: mapAuthor(row),
  }
}

export async function listMessages(conversationId: string, viewerId: string) {
  const q = await connect()
  const { rows } = await q.query<Row>(
    `${MESSAGE_SELECT} where m.conversation_id = $1 order by m.created_at asc`,
    [conversationId],
  )
  // Opening a thread marks the other side's messages as read.
  await q.query(
    `update messages set read_by = array_append(read_by, $1)
      where conversation_id = $2 and sender_id <> $1 and not ($1 = any(read_by))`,
    [viewerId, conversationId],
  )
  return rows.map((row) => mapMessage(row, viewerId))
}

export async function sendMessage(conversationId: string, senderId: string, body: string) {
  const q = await connect()
  const id = uid()
  const at = nowISO()
  await q.query(
    `insert into messages (id, conversation_id, sender_id, body, read_by, created_at)
     values ($1,$2,$3,$4,$5,$6)`,
    [id, conversationId, senderId, body, [senderId], at],
  )
  await q.query('update conversations set updated_at = $2 where id = $1', [conversationId, at])
  const { rows } = await q.query<Row>(`${MESSAGE_SELECT} where m.id = $1`, [id])
  return rows[0] ? mapMessage(rows[0], senderId) : null
}

/* --------------------------------------------------------------- activity */

export async function logActivity(input: {
  type: ActivityType
  actorId: string
  text: string
  postId?: string
  targetUserId?: string
}) {
  const q = await connect()
  await q.query(
    `insert into activities (id, type, actor_id, post_id, target_user_id, text, created_at)
     values ($1,$2,$3,$4,$5,$6,$7)`,
    [
      uid(),
      input.type,
      input.actorId,
      input.postId ?? null,
      input.targetUserId ?? null,
      input.text,
      nowISO(),
    ],
  )
}

export async function listActivity(limit: number) {
  const q = await connect()
  const { rows } = await q.query<Row>(
    `select a.id, a.type, a.text, a.created_at, a.post_id, p.title as post_title,
            u.name as a_name, u.avatar as a_avatar, u.role as a_role, u.domain as a_domain,
            u.headline as a_headline, u.years as a_years, u.company as a_company, a.actor_id
     from activities a
     left join users u on u.id = a.actor_id
     left join posts p on p.id = a.post_id
     order by a.created_at desc
     limit $1`,
    [Math.min(limit, 40)],
  )
  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    text: row.text,
    createdAt: row.created_at,
    actor: row.a_name
      ? {
          id: row.actor_id,
          name: row.a_name,
          avatar: row.a_avatar,
          role: row.a_role,
          domain: row.a_domain,
          headline: row.a_headline,
          years: num(row.a_years),
          company: row.a_company,
        }
      : null,
    postTitle: row.post_title ?? null,
    postId: row.post_id ?? null,
  }))
}

export async function stats() {
  const q = await connect()
  const { rows } = await q.query<Row>(
    `select
       (select count(*)::int from users) as members,
       (select count(*)::int from users where role = 'senior') as mentors,
       (select count(*)::int from users where role = 'junior') as juniors,
       (select count(*)::int from posts) as posts,
       (select count(*)::int from comments) as suggestions,
       (select count(*)::int from requests where status = 'accepted') as connections,
       (select count(*)::int from requests where status = 'pending') as pending`,
  )
  const totals = rows[0] ?? {}

  const { rows: domainRows } = await q.query<Row>(
    `select d.domain,
            (select count(*)::int from posts p where p.domain = d.domain) as posts,
            (select count(*)::int from users u where u.domain = d.domain and u.role = 'senior') as mentors
     from (values ('tech'), ('finance'), ('law'), ('news')) as d(domain)`,
  )

  const { rows: dateRows } = await q.query<{ created_at: string }>(
    'select created_at from posts',
  )
  const dayMs = 24 * 60 * 60 * 1000
  const now = Date.now()
  const last7Days = Array.from({ length: 7 }, (_, index) => {
    const dayStart = now - (6 - index) * dayMs
    const label = new Date(dayStart).toLocaleDateString('en-IN', { weekday: 'short' })
    const count = dateRows.filter((row) => {
      const created = new Date(row.created_at).getTime()
      return created >= dayStart - dayMs / 2 && created < dayStart + dayMs / 2
    }).length
    return { label, count }
  })

  return {
    totals: {
      members: num(totals.members),
      mentors: num(totals.mentors),
      juniors: num(totals.juniors),
      posts: num(totals.posts),
      suggestions: num(totals.suggestions),
      connections: num(totals.connections),
      pending: num(totals.pending),
    },
    postsPerDomain: domainRows.map((row) => ({
      domain: row.domain as Domain,
      posts: num(row.posts),
      mentors: num(row.mentors),
    })),
    last7Days,
  }
}

export async function countUsers(): Promise<number> {
  const q = await connect()
  const { rows } = await q.query<{ count: number }>('select count(*)::int as count from users')
  return num(rows[0]?.count)
}

/** Latest request between two people, in either direction. */
export async function requestBetween(a: string, b: string): Promise<RequestStatus | null> {
  const q = await connect()
  const { rows } = await q.query<{ status: RequestStatus }>(
    `select status from requests
      where (from_id = $1 and to_id = $2) or (from_id = $2 and to_id = $1)
      order by created_at desc limit 1`,
    [a, b],
  )
  return rows[0]?.status ?? null
}

/** A compact author card for a single person. */
export async function authorById(id: string): Promise<Author | null> {
  const q = await connect()
  const { rows } = await q.query<Row>(
    'select id, name, avatar, role, domain, headline, years, company from users where id = $1',
    [id],
  )
  return rows[0] ? authorSummary(rows[0]) : null
}

/* ---------------------------------------------------------------- account */

export async function notificationCounts(userId: string) {
  const q = await connect()
  const { rows } = await q.query<Row>(
    `select
       (select count(*)::int from requests
         where to_id = $1 and status = 'pending') as pending_requests,
       (select count(*)::int from messages m
          join conversations c on c.id = m.conversation_id
         where $1 = any(c.members)
           and m.sender_id <> $1
           and not ($1 = any(m.read_by))) as unread_messages`,
    [userId],
  )
  return {
    pendingRequests: num(rows[0]?.pending_requests),
    unreadMessages: num(rows[0]?.unread_messages),
  }
}

export async function updatePost(
  id: string,
  authorId: string,
  patch: { title?: string; body?: string; domain?: Domain; kind?: PostKind; tags?: string[] },
) {
  const q = await connect()
  const { rows } = await q.query<{ author_id: string }>('select author_id from posts where id = $1', [
    id,
  ])
  if (!rows[0]) return { status: 'missing' as const }
  if (rows[0].author_id !== authorId) return { status: 'forbidden' as const }

  const sets: string[] = []
  const params: unknown[] = [id]
  const add = (column: string, value: unknown) => {
    params.push(value)
    sets.push(`${column} = $${params.length}`)
  }
  if (patch.title !== undefined) add('title', patch.title)
  if (patch.body !== undefined) add('body', patch.body)
  if (patch.domain !== undefined) add('domain', patch.domain)
  if (patch.kind !== undefined) add('kind', patch.kind)
  if (patch.tags !== undefined) add('tags', patch.tags)

  if (sets.length) await q.query(`update posts set ${sets.join(', ')} where id = $1`, params)
  return { status: 'ok' as const, post: await getPost(id, authorId) }
}

export async function updatePassword(id: string, passwordHash: string) {
  const q = await connect()
  await q.query('update users set password_hash = $2 where id = $1', [id, passwordHash])
}

/** Removes the account and everything hanging off it (foreign keys cascade). */
export async function deleteUser(id: string) {
  const q = await connect()
  await q.query(
    `delete from conversations c
      where $1 = any(c.members)
        and not exists (select 1 from users u where u.id <> $1 and u.id = any(c.members))`,
    [id],
  )
  await q.query('delete from users where id = $1', [id])
}
