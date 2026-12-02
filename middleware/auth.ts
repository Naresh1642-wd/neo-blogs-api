import type { NextFunction, Request, Response } from 'express'
import jwt, { type JwtPayload } from 'jsonwebtoken'
import mongoose from 'mongoose'

import User from '../models/user.js'

interface AuthTokenPayload extends JwtPayload {
  id?: string
  /** tokenVersion at sign-in; missing on tokens issued before revocation existed. */
  tv?: number
}

/** Verifies the signature and expiry of the bearer token, or returns undefined. */
function readToken(req: Request): AuthTokenPayload | undefined {
  const authHeader = req.headers.authorization
  if (!authHeader || !authHeader.startsWith('Bearer ')) return undefined

  const token = authHeader.split(' ')[1]
  const secret = process.env.JWT_SECRET_KEY
  if (!token || !secret) return undefined

  try {
    return jwt.verify(token, secret) as AuthTokenPayload
  } catch {
    return undefined
  }
}

/**
 * A valid signature is not enough: the account must still exist, must not be
 * suspended, and must not have been signed out everywhere since the token was issued.
 */
async function activeUserId(payload: AuthTokenPayload | undefined): Promise<string | undefined> {
  if (!payload?.id || !mongoose.isValidObjectId(payload.id)) return undefined
  const user = await User.findById(payload.id).select('status tokenVersion').lean()
  if (!user || user.status === 'suspended') return undefined
  if ((user.tokenVersion ?? 0) !== (payload.tv ?? 0)) return undefined
  return String(user._id)
}

/** Requires a valid, unrevoked session. Every token is verified against our own secret. */
const auth = async (req: Request, res: Response, next: NextFunction) => {
  if (!process.env.JWT_SECRET_KEY) {
    return res.status(500).json({ message: 'Server configuration error' })
  }
  if (!req.headers.authorization?.startsWith('Bearer ')) {
    return res.status(401).json({ message: 'Authentication required' })
  }

  try {
    const userId = await activeUserId(readToken(req))
    if (!userId) {
      return res.status(401).json({ message: 'Your session has ended. Please sign in again.' })
    }
    req.userId = userId
    return next()
  } catch (error) {
    return next(error)
  }
}

/** Sets req.userId when a valid session is present but never rejects. */
export const optionalAuth = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    req.userId = await activeUserId(readToken(req))
  } catch {
    req.userId = undefined
  }
  next()
}

export default auth
