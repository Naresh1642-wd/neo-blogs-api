import mongoose from 'mongoose'

export interface IAuditLog {
  actorId?: string
  actorName?: string
  actorRole?: string
  /** e.g. admin.login, admin.login.failed, user.suspend */
  action: string
  targetType?: string
  targetId?: string
  /** Extra detail: reason, before/after values. Never passwords or tokens. */
  meta?: Record<string, unknown>
  ip?: string
  userAgent?: string
  createdAt: Date
}

const auditLogSchema = new mongoose.Schema<IAuditLog>(
  {
    actorId: { type: String, index: true },
    actorName: String,
    actorRole: String,
    action: { type: String, required: true, index: true },
    targetType: String,
    targetId: String,
    meta: { type: mongoose.Schema.Types.Mixed, default: {} },
    ip: String,
    userAgent: String,
    createdAt: { type: Date, default: () => new Date(), index: true },
  },
  { versionKey: false }
)

// Append-only by design: nothing in the API updates or deletes audit entries.
const AuditLog = mongoose.model<IAuditLog>('AuditLog', auditLogSchema)

export default AuditLog
