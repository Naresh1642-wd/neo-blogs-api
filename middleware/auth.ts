import type { NextFunction, Request, Response } from 'express'
import jwt, { type JwtPayload } from 'jsonwebtoken'

interface AuthTokenPayload extends JwtPayload {
  id?: string
}

/** Returns the verified user id for a request, or undefined. */
function readUserId(req: Request): string | undefined {
  const authHeader = req.headers.authorization
  if (!authHeader || !authHeader.startsWith('Bearer ')) return undefined

  const token = authHeader.split(' ')[1]
  const secret = process.env.JWT_SECRET_KEY
  if (!token || !secret) return undefined

  try {
    const decoded = jwt.verify(token, secret) as AuthTokenPayload
    return decoded?.id
  } catch {
    return undefined
  }
}

/** Requires a valid token. Every token is verified against our own secret. */
const auth = (req: Request, res: Response, next: NextFunction) => {
  if (!process.env.JWT_SECRET_KEY) {
    return res.status(500).json({ message: 'Server configuration error' })
  }
  if (!req.headers.authorization?.startsWith('Bearer ')) {
    return res.status(401).json({ message: 'Authentication required' })
  }

  const userId = readUserId(req)
  if (!userId) {
    return res.status(401).json({ message: 'Invalid or expired token' })
  }

  req.userId = userId
  return next()
}

/** Sets req.userId when a valid token is present but never rejects. */
export const optionalAuth = (req: Request, _res: Response, next: NextFunction) => {
  req.userId = readUserId(req)
  next()
}

export default auth
