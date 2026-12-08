import { Router } from 'express'
import { currentUserId, handle, requireAuth } from '../middleware.js'
import {
  authorById,
  createConversation,
  findUserRaw,
  getConversation,
  listConversations,
  listMessages,
  openConversation,
  sendMessage,
} from '../repo.js'

export const dmRouter = Router()

dmRouter.get(
  '/conversations',
  requireAuth,
  handle(async (req, res) => {
    res.json({ conversations: await listConversations(currentUserId(req)!) })
  }),
)

dmRouter.post(
  '/conversations',
  requireAuth,
  handle(async (req, res) => {
    const me = currentUserId(req)!
    const { userId } = req.body ?? {}
    if (typeof userId !== 'string') {
      return res.status(400).json({ error: 'Pick someone to message.' })
    }
    if (userId === me) return res.status(400).json({ error: 'You cannot message yourself.' })
    if (!(await findUserRaw(userId))) {
      return res.status(404).json({ error: 'That person is not on Pocket Mentor.' })
    }

    const conversation = await openConversation(me, userId)
    res.json({ conversation: { id: conversation.id, peer: await authorById(userId) } })
  }),
)

dmRouter.get(
  '/conversations/:id/messages',
  requireAuth,
  handle(async (req, res) => {
    const me = currentUserId(req)!
    const conversation = await getConversation(req.params.id)
    if (!conversation || !conversation.members.includes(me)) {
      return res.status(404).json({ error: 'Conversation not found.' })
    }

    const messages = await listMessages(conversation.id, me)
    const peerId = conversation.members.find((member) => member !== me)
    res.json({
      conversation: { id: conversation.id, peer: peerId ? await authorById(peerId) : null },
      messages,
    })
  }),
)

dmRouter.post(
  '/conversations/:id/messages',
  requireAuth,
  handle(async (req, res) => {
    const me = currentUserId(req)!
    const conversation = await getConversation(req.params.id)
    if (!conversation || !conversation.members.includes(me)) {
      return res.status(404).json({ error: 'Conversation not found.' })
    }

    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : ''
    if (!body) return res.status(400).json({ error: 'Type a message first.' })

    const message = await sendMessage(conversation.id, me, body.slice(0, 4000))
    res.status(201).json({ message })
  }),
)

// Kept for symmetry with the old module surface.
export { createConversation }
