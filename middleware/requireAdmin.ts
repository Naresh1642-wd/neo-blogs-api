import type { NextFunction, Request, Response } from 'express'

import mongoose from 'mongoose'

import Role from '../models/role.js'
import User from '../models/user.js'
import { combinePermissions, hasPermission, isAdminRole } from '../utils/permissions.js'

/**
 * Must run after `auth`. Reloads the user from the database on every request, so a
 * demotion or suspension takes effect immediately instead of when their token expires.
 */
export const requireAdmin = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = await User.findById(req.userId).select('name role roleId permissions status')
    if (!user || !isAdminRole(user.role)) {
      return res.status(403).json({ message: 'Admin access required' })
    }
    if (user.status === 'suspended') {
      return res.status(403).json({ message: 'This account has been suspended' })
    }
    // Role permissions are read fresh, so editing a role changes its members' access at once.
    const role =
      user.role === 'admin' && user.roleId && mongoose.isValidObjectId(user.roleId)
        ? await Role.findById(user.roleId).select('permissions').lean()
        : null
    req.admin = {
      id: String(user._id),
      name: user.name,
      role: user.role as 'admin' | 'superadmin',
      permissions: combinePermissions(role?.permissions ?? [], user.permissions || []),
    }
    return next()
  } catch (error) {
    return next(error)
  }
}

/** Use after requireAdmin. Super admins always pass; admins need the permission granted. */
export const requirePermission =
  (permission: string) => (req: Request, res: Response, next: NextFunction) => {
    const admin = req.admin
    if (admin && hasPermission(admin.role, admin.permissions, permission)) return next()
    return res.status(403).json({ message: 'You do not have permission to do that' })
  }

/** Use after requireAdmin. For actions only the super admin may take. */
export const requireSuperAdmin = (req: Request, res: Response, next: NextFunction) => {
  if (req.admin?.role === 'superadmin') return next()
  return res.status(403).json({ message: 'Super admin access required' })
}
