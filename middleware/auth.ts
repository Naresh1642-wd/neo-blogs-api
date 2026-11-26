import type { NextFunction, Request, Response } from 'express'
import jwt, { type JwtPayload } from 'jsonwebtoken'

interface AuthTokenPayload extends JwtPayload {
  id?: string
}

const auth = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Authentication required' })
    }

    const token = authHeader.split(' ')[1]
    const isCustomAuth = token.length < 500

    let decodedData: AuthTokenPayload | string | null

    if (token && isCustomAuth) {
      const secret = process.env.JWT_SECRET_KEY
      if (!secret) {
        return res.status(500).json({ message: 'Server configuration error' })
      }
      decodedData = jwt.verify(token, secret) as AuthTokenPayload
      req.userId = decodedData?.id
    } else {
      decodedData = jwt.decode(token) as AuthTokenPayload | null
      req.userId = decodedData?.sub
    }

    return next()
  } catch (error) {
    return res.status(401).json({ message: 'Invalid or expired token' })
  }
}

export default auth
