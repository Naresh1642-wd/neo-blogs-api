/**
 * Roles module (super admin only): named permission sets, and one place to change
 * any account's access. Every change is written to the audit log.
 */
import mongoose from 'mongoose'

import Role, { ROLE_COLORS, type RoleColor } from '../models/role.js'
import User from '../models/user.js'
import { badRequest, conflict, forbidden, notFound } from '../utils/errors.js'
import { GRANTABLE_PERMISSIONS, cleanPermissions, normalizeRole, type Role as Tier } from '../utils/permissions.js'
import { escapeRegex } from '../utils/postRules.js'
import {
  actor,
  adminView,
  assertAnotherActiveSuperAdmin,
  findUser,
  loadRoleMap,
  resolveRoleId,
  signOutEverywhere,
  text,
  type Admin,
  type Body,
  type RequestContext,
} from './adminService.js'
import { recordAudit } from './auditService.js'

const RESERVED_NAMES = new Set(['super admin', 'superadmin', 'admin', 'reader', 'user'])

function roleView(role: { _id: unknown; name: string; description?: string; permissions?: string[]; color?: string; createdAt?: Date; updatedAt?: Date }, memberCount = 0) {
  return {
    _id: String(role._id),
    name: role.name,
    description: role.description || '',
    permissions: cleanPermissions(role.permissions),
    color: role.color || 'indigo',
    memberCount,
    createdAt: role.createdAt,
    updatedAt: role.updatedAt,
  }
}

function parseRoleBody(body: Body, partial: boolean) {
  const out: { name?: string; key?: string; description?: string; permissions?: string[]; color?: RoleColor } = {}

  if (!partial || body.name !== undefined) {
    const name = text(body.name).replace(/\s+/g, ' ')
    if (name.length < 2 || name.length > 40) throw badRequest('Role names must be 2-40 characters')
    if (RESERVED_NAMES.has(name.toLowerCase())) throw badRequest(`"${name}" is a built-in tier, choose another name`)
    out.name = name
    out.key = name.toLowerCase()
  }
  if (!partial || body.description !== undefined) {
    const description = text(body.description)
    if (description.length > 200) throw badRequest('Descriptions are limited to 200 characters')
    out.description = description
  }
  if (!partial || body.permissions !== undefined) out.permissions = cleanPermissions(body.permissions)
  if (!partial || body.color !== undefined) {
    const color = text(body.color) as RoleColor
    out.color = (ROLE_COLORS as readonly string[]).includes(color) ? color : 'indigo'
  }
  return out
}

async function findRole(id: string) {
  if (!mongoose.isValidObjectId(id)) throw notFound('Role not found')
  const role = await Role.findById(id)
  if (!role) throw notFound('Role not found')
  return role
}

/* -------------------------------------------------------------------------- */
/* roles                                                                      */
/* -------------------------------------------------------------------------- */

export async function listRoles() {
  const [roles, counts] = await Promise.all([
    Role.find().sort({ name: 1 }).lean(),
    User.aggregate<{ _id: string; n: number }>([
      { $match: { role: 'admin', roleId: { $exists: true, $ne: null } } },
      { $group: { _id: '$roleId', n: { $sum: 1 } } },
    ]),
  ])
  const byRole = new Map(counts.map((c) => [c._id, c.n]))
  const [unassigned, superAdmins] = await Promise.all([
    User.countDocuments({ role: 'admin', $or: [{ roleId: { $exists: false } }, { roleId: null }] }),
    User.countDocuments({ role: 'superadmin' }),
  ])
  return {
    results: roles.map((r) => roleView(r, byRole.get(String(r._id)) ?? 0)),
    grantable: GRANTABLE_PERMISSIONS,
    colors: ROLE_COLORS,
    unassignedAdmins: unassigned,
    superAdmins,
  }
}

export async function createRole(admin: Admin, body: Body, ctx: RequestContext) {
  const data = parseRoleBody(body, false)
  if (await Role.exists({ key: data.key })) throw conflict('A role with that name already exists')

  const role = await Role.create({ ...data, createdBy: admin.id })
  await recordAudit({
    action: 'role.create',
    targetType: 'role',
    targetId: String(role._id),
    meta: { name: role.name, permissions: role.permissions },
    ...actor(admin, ctx),
  })
  return roleView(role)
}

export async function updateRole(admin: Admin, id: string, body: Body, ctx: RequestContext) {
  const role = await findRole(id)
  const data = parseRoleBody(body, true)
  if (data.key && data.key !== role.key && (await Role.exists({ key: data.key }))) {
    throw conflict('A role with that name already exists')
  }

  const before = { name: role.name, permissions: [...role.permissions] }
  role.set(data)
  await role.save()

  const members = await User.countDocuments({ role: 'admin', roleId: id })
  await recordAudit({
    action: 'role.update',
    targetType: 'role',
    targetId: id,
    meta: {
      name: role.name,
      renamedFrom: before.name !== role.name ? before.name : undefined,
      before: before.permissions,
      after: role.permissions,
      membersAffected: members,
    },
    ...actor(admin, ctx),
  })
  return roleView(role, members)
}

/**
 * Deleting a role that still has members needs `reassignTo`: another role id, or
 * "none" to leave them as admins with only their extra permissions.
 */
export async function deleteRole(admin: Admin, id: string, body: Body, ctx: RequestContext) {
  const role = await findRole(id)
  const members = await User.countDocuments({ roleId: id })
  const reassign = text(body.reassignTo)

  if (members > 0) {
    if (!reassign) {
      throw conflict(`This role has ${members} member${members === 1 ? '' : 's'}. Choose where to move them first.`)
    }
    if (reassign === id) throw badRequest('Choose a different role to move members to')
    const target = reassign === 'none' ? null : await resolveRoleId(reassign)
    await User.updateMany({ roleId: id }, target ? { $set: { roleId: target } } : { $unset: { roleId: 1 } })
  }

  await role.deleteOne()
  await recordAudit({
    action: 'role.delete',
    targetType: 'role',
    targetId: id,
    meta: { name: role.name, membersMoved: members, movedTo: members ? reassign : undefined },
    ...actor(admin, ctx),
  })
  return { message: `Deleted the ${role.name} role` }
}

export async function listRoleMembers(id: string) {
  await findRole(id)
  const users = await User.find({ role: 'admin', roleId: id }).sort({ name: 1 })
  const roles = await loadRoleMap([id])
  return { results: users.map((u) => adminView(u, roles)) }
}

/* -------------------------------------------------------------------------- */
/* access                                                                     */
/* -------------------------------------------------------------------------- */

/** Any account, reader or staff, for the "add people" pickers. */
export async function searchAccounts(query: Record<string, unknown>) {
  const q = text(query.q)
  if (q.length < 2) return { results: [] }
  const rx = new RegExp(escapeRegex(q), 'i')
  const users = await User.find({ $or: [{ name: rx }, { email: rx }] }).sort({ name: 1 }).limit(10)
  const roles = await loadRoleMap(users.map((u) => u.roleId))
  return { results: users.map((u) => adminView(u, roles)) }
}

/**
 * The single place to change what an account can do.
 * body: { role: 'user' | 'admin' | 'superadmin', roleId?: string | null, permissions?: string[] }
 */
export async function setAccess(admin: Admin, id: string, body: Body, ctx: RequestContext) {
  const tierInput = text(body.role)
  if (tierInput !== 'user' && tierInput !== 'admin' && tierInput !== 'superadmin') {
    throw badRequest('Access level must be reader, admin or super admin')
  }
  const tier = tierInput as Tier
  const user = await findUser(id)
  if (String(user._id) === admin.id) {
    throw forbidden('You cannot change your own access. Ask another super admin.')
  }

  const beforeTier = normalizeRole(user.role)
  const beforeRoles = await loadRoleMap([user.roleId])
  const before = {
    role: beforeTier,
    roleName: user.roleId ? beforeRoles.get(user.roleId)?.name ?? null : null,
    extra: [...(user.permissions || [])],
  }

  if (beforeTier === 'superadmin' && tier !== 'superadmin') await assertAnotherActiveSuperAdmin(id)

  if (tier === 'admin') {
    user.role = 'admin'
    user.roleId = (await resolveRoleId(body.roleId)) ?? undefined
    user.permissions = cleanPermissions(body.permissions)
  } else {
    // Readers have no staff powers; super admins implicitly have everything.
    user.role = tier === 'user' ? undefined : 'superadmin'
    user.roleId = undefined
    user.permissions = []
  }

  // Losing staff access or super admin powers ends their current sessions.
  const downgraded =
    (beforeTier !== 'user' && tier === 'user') || (beforeTier === 'superadmin' && tier !== 'superadmin')
  if (downgraded) signOutEverywhere(user)
  await user.save()

  const roles = await loadRoleMap([user.roleId])
  const view = adminView(user, roles)
  await recordAudit({
    action: 'access.change',
    targetType: 'account',
    targetId: id,
    meta: {
      name: user.name,
      email: user.email,
      before: `${before.role}${before.roleName ? ` (${before.roleName})` : ''}${before.extra.length ? ` +${before.extra.length} extra` : ''}`,
      after: `${view.role}${view.roleName ? ` (${view.roleName})` : ''}${view.extraPermissions.length ? ` +${view.extraPermissions.length} extra` : ''}`,
      permissions: view.permissions,
    },
    ...actor(admin, ctx),
  })
  return view
}
