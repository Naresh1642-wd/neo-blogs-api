import crypto from 'node:crypto'

/** Random URL-safe token to email to the user, plus its stored hash. */
export function createToken(): { token: string; hash: string } {
  const token = crypto.randomBytes(32).toString('hex')
  return { token, hash: hashToken(token) }
}

/** Only the hash is stored, so a database leak cannot be used to reset accounts. */
export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}

export const HOUR_MS = 60 * 60 * 1000
