import { Router } from 'express'
import { currentUserId, handle, requireAuth } from '../middleware.js'
import {
  createConversation,
  createRequest,
  findConversationBetween,
  findExistingRequest,
  findRequest,
  findUserRaw,
  listRequests,
  logActivity,
  sendMessage,
  setRequestStatus,
} from '../repo.js'
import { q } from '../util.js'

export const requestsRouter = Router()

/** A junior asks a senior for mentorship. */
requestsRouter.post(
  '/',
  requireAuth,
  handle(async (req, res) => {
    const userId = currentUserId(req)!
    const { toId, message } = req.body ?? {}

    if (typeof toId !== 'string') return res.status(400).json({ error: 'Pick someone to ask.' })
    if (toId === userId) return res.status(400).json({ error: 'You cannot request yourself.' })

    const target = await findUserRaw(toId)
    if (!target) return res.status(404).json({ error: 'That person is not on Pocket Mentor.' })
    if (target.role !== 'senior') {
      return res.status(400).json({ error: 'Mentor requests go to senior members only.' })
    }
    if (typeof message !== 'string' || message.trim().length < 15) {
      return res
        .status(400)
        .json({ error: 'Write a short note (15+ characters) about what you need help with.' })
    }

    const existing = await findExistingRequest(userId, toId)
    if (existing) {
      return res.status(409).json({
        error:
          existing.status === 'accepted'
            ? 'You are already connected with this mentor. Open your messages.'
            : 'You already have a pending request with this mentor.',
      })
    }

    const request = await createRequest(userId, toId, message.trim().slice(0, 1000))
    await logActivity({
      type: 'request',
      actorId: userId,
      targetUserId: toId,
      text: `sent a mentorship request to ${target.name}`,
    })
    res.status(201).json({ request })
  }),
)

requestsRouter.get(
  '/',
  requireAuth,
  handle(async (req, res) => {
    const box = q(req.query.box) === 'outgoing' ? 'outgoing' : 'incoming'
    res.json({ requests: await listRequests(currentUserId(req)!, box) })
  }),
)

/** Accept or decline. Accepting opens the thread, once. */
requestsRouter.patch(
  '/:id',
  requireAuth,
  handle(async (req, res) => {
    const userId = currentUserId(req)!
    const request = await findRequest(req.params.id)
    if (!request) return res.status(404).json({ error: 'That request no longer exists.' })
    if (request.toId !== userId) {
      return res.status(403).json({ error: 'Only the mentor can answer this request.' })
    }

    const status = req.body?.status
    if (status !== 'accepted' && status !== 'declined') {
      return res.status(400).json({ error: 'Status must be accepted or declined.' })
    }

    await setRequestStatus(request.id, status)

    if (status === 'accepted') {
      const junior = await findUserRaw(request.fromId)
      const existing = await findConversationBetween(request.fromId, request.toId)
      const conversation = existing ?? (await createConversation(request.fromId, request.toId))

      // Only greet when the thread is new, so re-connecting does not post
      // a second "Accepted your request" message.
      if (!existing) {
        await sendMessage(
          conversation.id,
          request.toId,
          `Accepted your request${junior ? `, ${junior.name.split(' ')[0]}` : ''}. Happy to help. What would you like to start with?`,
        )
      }

      await logActivity({
        type: 'accepted',
        actorId: request.toId,
        targetUserId: request.fromId,
        text: 'accepted a mentorship request',
      })
    }

    res.json({ request: await findRequest(request.id) })
  }),
)
