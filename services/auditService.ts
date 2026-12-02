import AuditLog, { type IAuditLog } from '../models/auditLog.js'

export type AuditEntry = Omit<IAuditLog, 'createdAt'>

/** Records an action. Never throws: a logging failure must not break the request. */
export async function recordAudit(entry: AuditEntry): Promise<void> {
  try {
    await AuditLog.create(entry)
  } catch (error) {
    console.error('[audit] failed to record', entry.action, error instanceof Error ? error.message : error)
  }
}
