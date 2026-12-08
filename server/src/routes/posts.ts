import { Router } from 'express'
import { currentUserId, handle, optionalAuth, requireAuth } from '../middleware.js'
import {
  createComment,
  createPost,
  deletePost,
  updatePost,
  getPost,
  listComments,
  listPosts,
  logActivity,
  toggleLike,
} from '../repo.js'
import { q } from '../util.js'
import { DOMAINS, type Domain, type PostKind } from '../types.js'

export const postsRouter = Router()

const KINDS: PostKind[] = ['experience', 'question', 'resource']
const SORTS = ['recent', 'top', 'discussed'] as const

/** GET /api/posts — the feed, filterable by room, kind, author and search. */
postsRouter.get(
  '/',
  optionalAuth,
  handle(async (req, res) => {
    const domain = q(req.query.domain)
    const kind = q(req.query.kind)
    const sort = q(req.query.sort)

    const posts = await listPosts({
      domain: DOMAINS.includes(domain as Domain) ? (domain as Domain) : undefined,
      kind: KINDS.includes(kind as PostKind) ? (kind as PostKind) : undefined,
      authorId: q(req.query.authorId),
      search: q(req.query.q),
      sort: SORTS.includes(sort as (typeof SORTS)[number])
        ? (sort as (typeof SORTS)[number])
        : 'recent',
      limit: Number(q(req.query.limit) ?? 50) || 50,
      offset: Number(q(req.query.offset) ?? 0) || 0,
      viewerId: currentUserId(req),
    })
    res.json({ posts })
  }),
)

postsRouter.get(
  '/:id',
  optionalAuth,
  handle(async (req, res) => {
    const post = await getPost(req.params.id, currentUserId(req))
    if (!post) return res.status(404).json({ error: 'That post no longer exists.' })
    res.json({ post })
  }),
)

postsRouter.post(
  '/',
  requireAuth,
  handle(async (req, res) => {
    const userId = currentUserId(req)!
    const { title, body, domain, kind, tags } = req.body ?? {}

    if (typeof title !== 'string' || title.trim().length < 4) {
      return res.status(400).json({ error: 'Give your post a title of at least 4 characters.' })
    }
    if (typeof body !== 'string' || body.trim().length < 20) {
      return res.status(400).json({ error: 'Add a little more detail — at least 20 characters.' })
    }
    if (!DOMAINS.includes(domain)) {
      return res.status(400).json({ error: 'Pick a domain: tech, finance, law or news.' })
    }

    const post = await createPost({
      authorId: userId,
      title: title.trim().slice(0, 160),
      body: body.trim().slice(0, 6000),
      domain: domain as Domain,
      kind: KINDS.includes(kind) ? (kind as PostKind) : 'experience',
      tags: Array.isArray(tags)
        ? tags
            .filter((tag): tag is string => typeof tag === 'string')
            .map((tag) => tag.trim().toLowerCase().replace(/^#/, ''))
            .filter(Boolean)
            .slice(0, 5)
        : [],
    })

    await logActivity({
      type: 'post',
      actorId: userId,
      postId: post!.id,
      text: `posted in ${post!.domain}`,
    })

    res.status(201).json({ post })
  }),
)

postsRouter.delete(
  '/:id',
  requireAuth,
  handle(async (req, res) => {
    const result = await deletePost(req.params.id, currentUserId(req)!)
    if (result === 'missing') return res.status(404).json({ error: 'That post no longer exists.' })
    if (result === 'forbidden') {
      return res.status(403).json({ error: 'You can only delete your own posts.' })
    }
    res.json({ ok: true })
  }),
)

postsRouter.post(
  '/:id/like',
  requireAuth,
  handle(async (req, res) => {
    const result = await toggleLike(req.params.id, currentUserId(req)!)
    if (!result) return res.status(404).json({ error: 'That post no longer exists.' })
    res.json(result)
  }),
)

postsRouter.get(
  '/:id/comments',
  handle(async (req, res) => {
    res.json({ comments: await listComments(req.params.id) })
  }),
)

postsRouter.post(
  '/:id/comments',
  requireAuth,
  handle(async (req, res) => {
    const userId = currentUserId(req)!
    const post = await getPost(req.params.id)
    if (!post) return res.status(404).json({ error: 'That post no longer exists.' })

    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : ''
    if (body.length < 2) return res.status(400).json({ error: 'Write a suggestion first.' })

    const comment = await createComment(post.id, userId, body.slice(0, 2000))
    await logActivity({
      type: 'comment',
      actorId: userId,
      postId: post.id,
      text: 'added a suggestion',
    })
    res.status(201).json({ comment })
  }),
)

/** PATCH /api/posts/:id — the author fixes a typo or re-tags. */
postsRouter.patch(
  '/:id',
  requireAuth,
  handle(async (req, res) => {
    const { title, body, domain, kind, tags } = req.body ?? {}

    if (title !== undefined && (typeof title !== 'string' || title.trim().length < 4)) {
      return res.status(400).json({ error: 'Give your post a title of at least 4 characters.' })
    }
    if (body !== undefined && (typeof body !== 'string' || body.trim().length < 20)) {
      return res.status(400).json({ error: 'Add a little more detail — at least 20 characters.' })
    }
    if (domain !== undefined && !DOMAINS.includes(domain)) {
      return res.status(400).json({ error: 'Pick a domain: tech, finance, law or news.' })
    }

    const result = await updatePost(req.params.id, currentUserId(req)!, {
      title: typeof title === 'string' ? title.trim().slice(0, 160) : undefined,
      body: typeof body === 'string' ? body.trim().slice(0, 6000) : undefined,
      domain: domain as Domain | undefined,
      kind: KINDS.includes(kind) ? (kind as PostKind) : undefined,
      tags: Array.isArray(tags)
        ? tags
            .filter((tag): tag is string => typeof tag === 'string')
            .map((tag) => tag.trim().toLowerCase().replace(/^#/, ''))
            .filter(Boolean)
            .slice(0, 5)
        : undefined,
    })

    if (result.status === 'missing') {
      return res.status(404).json({ error: 'That post no longer exists.' })
    }
    if (result.status === 'forbidden') {
      return res.status(403).json({ error: 'You can only edit your own posts.' })
    }
    res.json({ post: result.post })
  }),
)
