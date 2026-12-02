import express from 'express'

import * as c from '../controllers/admin.js'
import auth from '../middleware/auth.js'
import { requireAdmin, requirePermission, requireSuperAdmin } from '../middleware/requireAdmin.js'
import { PERMISSIONS as P } from '../utils/permissions.js'
import { rateLimit } from '../utils/rateLimit.js'

const router = express.Router()

// Much stricter than the normal sign-in limit: this guards the most powerful accounts.
router.post('/login', rateLimit(8, 15 * 60 * 1000), c.login)

// Everything below needs a valid session AND a staff role checked against the database.
router.use(auth, requireAdmin)

router.get('/me', c.getMe)
router.get('/overview', c.getOverview)

// Readers
router.get('/users', requirePermission(P.USERS_VIEW), c.listUsers)
router.patch('/users/:id/status', requirePermission(P.USERS_SUSPEND), c.setUserStatus)
router.post('/users/:id/reset-password', requirePermission(P.USERS_RESET_PASSWORD), c.sendUserPasswordReset)
router.delete('/users/:id', requirePermission(P.USERS_DELETE), c.deleteUser)

// Stories and comments
router.get('/posts', requirePermission(P.POSTS_VIEW), c.listPosts)
router.patch('/posts/:id/unpublish', requirePermission(P.POSTS_MODERATE), c.unpublishPost)
router.patch('/posts/:id/restore', requirePermission(P.POSTS_MODERATE), c.restorePost)
router.delete('/posts/:id', requirePermission(P.POSTS_DELETE), c.deletePost)
router.get('/comments', requirePermission(P.COMMENTS_MODERATE), c.listComments)
router.delete('/posts/:id/comments/:commentId', requirePermission(P.COMMENTS_MODERATE), c.deleteComment)

// Staff accounts and the audit log: super admin only
router.get('/admins', requireSuperAdmin, c.listAdmins)
router.post('/admins', requireSuperAdmin, c.createAdmin)
router.patch('/admins/:id/permissions', requireSuperAdmin, c.setAdminPermissions)
router.patch('/admins/:id/role', requireSuperAdmin, c.setAdminRole)
router.patch('/admins/:id/status', requireSuperAdmin, c.setAdminStatus)
router.post('/admins/:id/password', requireSuperAdmin, c.setAdminPassword)
router.delete('/admins/:id', requireSuperAdmin, c.deleteAdmin)

router.get('/roles', requireSuperAdmin, c.listRoles)
router.post('/roles', requireSuperAdmin, c.createRole)
router.patch('/roles/:id', requireSuperAdmin, c.updateRole)
router.delete('/roles/:id', requireSuperAdmin, c.deleteRole)
router.get('/roles/:id/members', requireSuperAdmin, c.listRoleMembers)
router.get('/accounts', requireSuperAdmin, c.searchAccounts)
router.patch('/accounts/:id/access', requireSuperAdmin, c.setAccess)

router.get('/audit', requireSuperAdmin, c.listAudit)
router.get('/audit/export', requireSuperAdmin, c.exportAudit)

export default router
