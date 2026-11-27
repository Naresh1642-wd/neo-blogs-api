import type { NextFunction, Request, Response } from 'express'
import type { ParamsDictionary } from 'express-serve-static-core'

/** Forwards rejected promises to Express' error handler (Express 4 does not). */
export function asyncHandler<P = ParamsDictionary>(
  fn: (req: Request<P>, res: Response) => Promise<unknown>
) {
  return (req: Request<P>, res: Response, next: NextFunction) => {
    fn(req, res).catch(next)
  }
}

export function queryString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export function queryInt(value: unknown, fallback: number, max = 100): number {
  const n = parseInt(typeof value === 'string' ? value : '', 10)
  if (!Number.isFinite(n) || n < 1) return fallback
  return Math.min(n, max)
}
