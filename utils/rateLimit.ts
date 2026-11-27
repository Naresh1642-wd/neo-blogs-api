import type { NextFunction, Request, Response } from 'express'

interface Bucket {
  count: number
  resetAt: number
}

/**
 * Small in-memory limiter for email-sending endpoints. It is per server
 * instance, so on serverless hosts it is best-effort protection only.
 */
export function rateLimit(max: number, windowMs: number) {
  const buckets = new Map<string, Bucket>()

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now()
    const key = `${req.ip}:${req.path}:${req.userId ?? ''}`
    const bucket = buckets.get(key)

    if (!bucket || bucket.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs })
      // opportunistic cleanup so the map cannot grow without bound
      if (buckets.size > 5000) {
        for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k)
      }
      return next()
    }

    if (bucket.count >= max) {
      res.setHeader('Retry-After', Math.ceil((bucket.resetAt - now) / 1000))
      return res
        .status(429)
        .json({ message: 'Too many requests. Please try again later.' })
    }

    bucket.count += 1
    return next()
  }
}
