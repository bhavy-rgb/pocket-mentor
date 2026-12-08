import { Router } from 'express'
import { currentUserId, handle, optionalAuth, requireAuth } from '../middleware.js'
import {
  getUser,
  listPosts,
  listUsers,
  logActivity,
  requestBetween,
  suggestedMentors,
  toggleFollow,
  findUserRaw,
} from '../repo.js'
import { q } from '../util.js'
import { DOMAINS, type Domain, type Role } from '../types.js'

export const usersRouter = Router()

usersRouter.get(
  '/',
  optionalAuth,
  handle(async (req, res) => {
    const role = q(req.query.role)
    const domain = q(req.query.domain)
    const users = await listUsers({
      role: role === 'senior' || role === 'junior' ? (role as Role) : undefined,
      domain: DOMAINS.includes(domain as Domain) ? (domain as Domain) : undefined,
      search: q(req.query.q),
      limit: Number(q(req.query.limit) ?? 60) || 60,
      viewerId: currentUserId(req),
    })
    res.json({ users })
  }),
)

usersRouter.get(
  '/suggested',
  optionalAuth,
  handle(async (req, res) => {
    res.json({ users: await suggestedMentors(currentUserId(req)) })
  }),
)

usersRouter.get(
  '/:id',
  optionalAuth,
  handle(async (req, res) => {
    const viewer = currentUserId(req)
    const user = await getUser(req.params.id, viewer)
    if (!user) return res.status(404).json({ error: 'That person is not on Pocket Mentor.' })

    const [posts, requestStatus] = await Promise.all([
      listPosts({ authorId: user.id, viewerId: viewer }),
      viewer ? requestBetween(viewer, user.id) : Promise.resolve(null),
    ])

    res.json({ user, posts, requestStatus })
  }),
)

usersRouter.post(
  '/:id/follow',
  requireAuth,
  handle(async (req, res) => {
    const viewer = currentUserId(req)!
    if (viewer === req.params.id) {
      return res.status(400).json({ error: 'You cannot follow yourself.' })
    }
    const target = await findUserRaw(req.params.id)
    if (!target) return res.status(404).json({ error: 'That person is not on Pocket Mentor.' })

    const result = await toggleFollow(viewer, req.params.id)
    if (result.following) {
      await logActivity({
        type: 'follow',
        actorId: viewer,
        targetUserId: req.params.id,
        text: `started following ${target.name}`,
      })
    }
    res.json(result)
  }),
)
