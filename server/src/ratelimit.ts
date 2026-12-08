import type { NextFunction, Request, RequestHandler, Response } from 'express'

/**
 * A small in-memory sliding-window limiter. Enough to stop password guessing
 * against a single instance; a multi-instance deployment wants a shared store
 * (Redis) behind the same interface.
 */
interface Hit {
  count: number
  resetAt: number
}

const buckets = new Map<string, Hit>()
let lastSweep = Date.now()

function sweep(now: number) {
  if (now - lastSweep < 60_000) return
  lastSweep = now
  for (const [key, hit] of buckets) {
    if (hit.resetAt <= now) buckets.delete(key)
  }
}

export function rateLimit(options: {
  windowMs: number
  max: number
  message?: string
  key?: (req: Request) => string
}): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now()
    sweep(now)

    const identity = options.key
      ? options.key(req)
      : `${req.ip ?? 'unknown'}:${req.method}:${req.baseUrl}${req.path}`
    const existing = buckets.get(identity)

    if (!existing || existing.resetAt <= now) {
      buckets.set(identity, { count: 1, resetAt: now + options.windowMs })
      res.setHeader('X-RateLimit-Remaining', String(options.max - 1))
      return next()
    }

    existing.count += 1
    const remaining = Math.max(options.max - existing.count, 0)
    res.setHeader('X-RateLimit-Remaining', String(remaining))

    if (existing.count > options.max) {
      const retryAfter = Math.ceil((existing.resetAt - now) / 1000)
      res.setHeader('Retry-After', String(retryAfter))
      return res.status(429).json({
        error:
          options.message ??
          `Too many attempts. Try again in ${Math.ceil(retryAfter / 60)} minute${retryAfter > 90 ? 's' : ''}.`,
      })
    }

    next()
  }
}

/** Test helper: forget every recorded attempt. */
export function resetRateLimits(): void {
  buckets.clear()
}
