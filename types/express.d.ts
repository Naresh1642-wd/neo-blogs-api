export {}

declare global {
  namespace Express {
    interface Request {
      userId?: string
      /** Set by requireAdmin: the verified admin making this request. */
      admin?: { id: string; name: string; role: 'admin' | 'superadmin'; permissions: string[] }
    }
  }
}
