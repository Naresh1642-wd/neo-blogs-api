/** HTTP layer for the admin area. Business rules live in services/adminService.ts. */
import type { Request } from 'express'

import * as admin from '../services/adminService.js'
import * as roles from '../services/roleService.js'
import { asyncHandler } from '../utils/http.js'

type Id = { id: string }
const me = (req: Request) => req.admin as admin.Admin
const body = (req: Request) => (req.body ?? {}) as Record<string, unknown>
const query = (req: Request) => (req.query ?? {}) as Record<string, unknown>
const ctx = (req: Request): admin.RequestContext => ({
  ip: req.ip,
  userAgent: req.get('user-agent')?.slice(0, 300),
})

// Session
export const login = asyncHandler(async (req, res) => {
  res.json(await admin.adminLogin(body(req), ctx(req)))
})
export const getMe = asyncHandler(async (req, res) => {
  res.json(admin.getAdminMe(me(req)))
})
export const getOverview = asyncHandler(async (req, res) => {
  res.json(await admin.getOverview(me(req)))
})

// Readers
export const listUsers = asyncHandler(async (req, res) => {
  res.json(await admin.listUsers(query(req)))
})
export const setUserStatus = asyncHandler<Id>(async (req, res) => {
  res.json(await admin.setUserStatus(me(req), req.params.id, body(req), ctx(req)))
})
export const sendUserPasswordReset = asyncHandler<Id>(async (req, res) => {
  res.json(await admin.sendUserPasswordReset(me(req), req.params.id, ctx(req)))
})
export const deleteUser = asyncHandler<Id>(async (req, res) => {
  res.json(await admin.deleteUser(me(req), req.params.id, body(req), ctx(req)))
})

// Stories and comments
export const listPosts = asyncHandler(async (req, res) => {
  res.json(await admin.listPosts(query(req)))
})
export const unpublishPost = asyncHandler<Id>(async (req, res) => {
  res.json(await admin.unpublishPost(me(req), req.params.id, body(req), ctx(req)))
})
export const restorePost = asyncHandler<Id>(async (req, res) => {
  res.json(await admin.restorePost(me(req), req.params.id, ctx(req)))
})
export const deletePost = asyncHandler<Id>(async (req, res) => {
  res.json(await admin.deletePost(me(req), req.params.id, body(req), ctx(req)))
})
export const listComments = asyncHandler(async (req, res) => {
  res.json(await admin.listComments(query(req)))
})
export const deleteComment = asyncHandler<Id & { commentId: string }>(async (req, res) => {
  res.json(
    await admin.deleteComment(me(req), req.params.id, req.params.commentId, body(req), ctx(req))
  )
})

// Staff accounts (super admin)
export const listAdmins = asyncHandler(async (_req, res) => {
  res.json(await admin.listAdmins())
})
export const createAdmin = asyncHandler(async (req, res) => {
  res.status(201).json(await admin.createAdmin(me(req), body(req), ctx(req)))
})
export const setAdminPermissions = asyncHandler<Id>(async (req, res) => {
  res.json(await admin.setAdminPermissions(me(req), req.params.id, body(req), ctx(req)))
})
export const setAdminRole = asyncHandler<Id>(async (req, res) => {
  res.json(await admin.setAdminRole(me(req), req.params.id, body(req), ctx(req)))
})
export const setAdminStatus = asyncHandler<Id>(async (req, res) => {
  res.json(await admin.setAdminStatus(me(req), req.params.id, body(req), ctx(req)))
})
export const setAdminPassword = asyncHandler<Id>(async (req, res) => {
  res.json(await admin.setAdminPassword(me(req), req.params.id, body(req), ctx(req)))
})
export const deleteAdmin = asyncHandler<Id>(async (req, res) => {
  res.json(await admin.deleteAdmin(me(req), req.params.id, ctx(req)))
})

// Audit log (super admin)
export const listAudit = asyncHandler(async (req, res) => {
  res.json(await admin.listAudit(query(req)))
})
export const exportAudit = asyncHandler(async (req, res) => {
  const csv = await admin.exportAuditCsv(me(req), query(req), ctx(req))
  const stamp = new Date().toISOString().slice(0, 10)
  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="neo-blogs-audit-${stamp}.csv"`)
  res.send(csv)
})

// Roles and access (super admin)
export const listRoles = asyncHandler(async (_req, res) => {
  res.json(await roles.listRoles())
})
export const createRole = asyncHandler(async (req, res) => {
  res.status(201).json(await roles.createRole(me(req), body(req), ctx(req)))
})
export const updateRole = asyncHandler<Id>(async (req, res) => {
  res.json(await roles.updateRole(me(req), req.params.id, body(req), ctx(req)))
})
export const deleteRole = asyncHandler<Id>(async (req, res) => {
  res.json(await roles.deleteRole(me(req), req.params.id, body(req), ctx(req)))
})
export const listRoleMembers = asyncHandler<Id>(async (req, res) => {
  res.json(await roles.listRoleMembers(req.params.id))
})
export const searchAccounts = asyncHandler(async (req, res) => {
  res.json(await roles.searchAccounts(query(req)))
})
export const setAccess = asyncHandler<Id>(async (req, res) => {
  res.json(await roles.setAccess(me(req), req.params.id, body(req), ctx(req)))
})
