/** Roles and the permissions an admin can be granted. Pure, so it is easy to unit test. */

export type Role = 'user' | 'admin' | 'superadmin'

export const PERMISSIONS = {
  USERS_VIEW: 'users.view',
  USERS_SUSPEND: 'users.suspend',
  USERS_RESET_PASSWORD: 'users.resetPassword',
  USERS_DELETE: 'users.delete',
  POSTS_VIEW: 'posts.view',
  POSTS_MODERATE: 'posts.moderate',
  POSTS_DELETE: 'posts.delete',
  COMMENTS_MODERATE: 'comments.moderate',
} as const

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS]

/** What a super admin can do beyond admin permissions. Never grantable to admins. */
export const SUPERADMIN_ONLY = ['admins.manage', 'permissions.grant', 'roles.manage', 'logs.view'] as const

export const GRANTABLE_PERMISSIONS: Permission[] = Object.values(PERMISSIONS)

export function normalizeRole(role: unknown): Role {
  return role === 'admin' || role === 'superadmin' ? role : 'user'
}

export const isAdminRole = (role: unknown): role is 'admin' | 'superadmin' =>
  role === 'admin' || role === 'superadmin'

/** A super admin can do everything; an admin only what was granted. */
export function hasPermission(role: unknown, granted: string[], permission: string): boolean {
  if (role === 'superadmin') return true
  return role === 'admin' && granted.includes(permission)
}

/** Only real, grantable permissions, de-duplicated. Drops anything stale or tampered. */
export function cleanPermissions(input: unknown): string[] {
  if (!Array.isArray(input)) return []
  const allowed = new Set<string>(GRANTABLE_PERMISSIONS)
  return [...new Set(input.filter((p): p is string => typeof p === 'string' && allowed.has(p)))]
}

/** An admin's grant: everything from their role plus any extra permissions. */
export function combinePermissions(rolePermissions: string[], extras: string[]): string[] {
  return cleanPermissions([...rolePermissions, ...extras])
}

/** The full list shown to the client, with super-admin powers expanded. */
export function effectivePermissions(role: unknown, granted: string[]): string[] {
  if (role === 'superadmin') return [...GRANTABLE_PERMISSIONS, ...SUPERADMIN_ONLY]
  // Drop anything that is not a real, grantable permission (e.g. stale or tampered data).
  return role === 'admin' ? granted.filter((p) => (GRANTABLE_PERMISSIONS as string[]).includes(p)) : []
}
