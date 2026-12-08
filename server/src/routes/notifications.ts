import { Router } from 'express'
import { currentUserId, handle, requireAuth } from '../middleware.js'
import { notificationCounts } from '../repo.js'

export const notificationsRouter = Router()

/** Counts for the nav badges: pending requests and unread messages. */
notificationsRouter.get(
  '/',
  requireAuth,
  handle(async (req, res) => {
    res.json(await notificationCounts(currentUserId(req)!))
  }),
)
