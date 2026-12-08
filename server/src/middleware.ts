import type { NextFunction, Request, RequestHandler, Response } from 'express'
import { verifyToken } from './auth.js'
import { userExists } from './repo.js'

export interface AuthedRequest extends Request {
  userId?: string
}

async function resolveUser(req: Request): Promise<string | null> {
  const header = req.headers.authorization
  if (!header || !header.startsWith('Bearer ')) return null
  const userId = verifyToken(header.slice(7).trim())
  if (!userId) return null
  return (await userExists(userId)) ? userId : null
}

/** Blocks the request with 401 unless a valid bearer token is present. */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  resolveUser(req)
    .then((userId) => {
      if (!userId) {
        res.status(401).json({ error: 'Please sign in to continue.' })
        return
      }
      ;(req as AuthedRequest).userId = userId
      next()
    })
    .catch(next)
}

/** Attaches the user when a token is present, but never blocks. */
export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  resolveUser(req)
    .then((userId) => {
      if (userId) (req as AuthedRequest).userId = userId
      next()
    })
    .catch(next)
}

export function currentUserId(req: Request): string | undefined {
  return (req as AuthedRequest).userId
}

/** Wraps an async handler so a rejected promise reaches the error middleware. */
export function handle(
  fn: (req: Request, res: Response) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res)).catch(next)
  }
}
