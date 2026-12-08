import { Router } from 'express'
import { handle } from '../middleware.js'
import { listActivity, stats } from '../repo.js'
import { q } from '../util.js'

export const activityRouter = Router()

/** "What's happening" ticker. */
activityRouter.get(
  '/',
  handle(async (req, res) => {
    const limit = Math.min(Number(q(req.query.limit) ?? 12) || 12, 40)
    res.json({ activity: await listActivity(limit) })
  }),
)

/** Numbers for the animated charts. */
activityRouter.get(
  '/stats',
  handle(async (_req, res) => {
    res.json(await stats())
  }),
)
