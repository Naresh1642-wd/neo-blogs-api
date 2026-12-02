/**
 * Admin operations. Knows nothing about Express. Failures are thrown as HttpError.
 * Every change made here is written to the audit log.
 */
import bcrypt from 'bcryptjs'
import mongoose from 'mongoose'

import AuditLog from '../models/auditLog.js'
import PostMessage from '../models/postMessage.js'
import Role from '../models/role.js'
import User from '../models/user.js'
import { badRequest, conflict, forbidden, notFound, unauthorized } from '../utils/errors.js'
import { isEmailConfigured, sendModerationEmail, sendPasswordResetEmail } from '../utils/mailer.js'
import {
  GRANTABLE_PERMISSIONS,
  cleanPermissions,
  combinePermissions,
  effectivePermissions,
  isAdminRole,
  normalizeRole,
} from '../utils/permissions.js'
import { effectiveStatus, escapeRegex, visibleFilter } from '../utils/postRules.js'
import { HOUR_MS, createToken } from '../utils/tokens.js'
import { recordAudit } from './auditService.js'
import { authResult } from './userService.js'

export interface RequestContext {
  ip?: string
  userAgent?: string
}

export type Admin = NonNullable<Express.Request['admin']>
export type UserDoc = InstanceType<typeof User>
export type Body = Record<string, unknown>

export interface RoleInfo {
  name: string
  color: string
  permissions: string[]
}

const PAGE_SIZE = 20
const MIN_ADMIN_PASSWORD = 8
const MAX_REASON = 300

/* -------------------------------------------------------------------------- */
/* helpers                                                                    */
/* -------------------------------------------------------------------------- */

export const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
export const pageOf = (v: unknown) => Math.max(1, parseInt(typeof v === 'string' ? v : '1', 10) || 1)

export function reasonOf(body: Body, required = false): string {
  const reason = text(body.reason).slice(0, MAX_REASON)
  if (required && !reason) throw badRequest('Please give a reason')
  return reason
}

export function actor(admin: Admin, ctx: RequestContext) {
  return { actorId: admin.id, actorName: admin.name, actorRole: admin.role, ...ctx }
}

/** Loads custom roles by id (all of them when no ids are given) for display. */
export async function loadRoleMap(ids?: (string | undefined)[]): Promise<Map<string, RoleInfo>> {
  const wanted = ids?.filter((id): id is string => Boolean(id) && mongoose.isValidObjectId(id))
  if (wanted && wanted.length === 0) return new Map()
  const roles = await Role.find(wanted ? { _id: { $in: wanted } } : {}).lean()
  return new Map(
    roles.map((r) => [String(r._id), { name: r.name, color: r.color, permissions: r.permissions || [] }])
  )
}

/** What admins see about an account. Never includes the password hash or tokens. */
export function adminView(user: UserDoc, roles?: Map<string, RoleInfo>) {
  const role = user.role === 'admin' && user.roleId ? roles?.get(user.roleId) : undefined
  const extras = user.permissions || []
  return {
    _id: String(user._id),
    name: user.name,
    email: user.email,
    avatar: user.avatar || '',
    role: normalizeRole(user.role),
    status: user.status === 'suspended' ? 'suspended' : 'active',
    roleId: role ? user.roleId : null,
    roleName: role?.name ?? null,
    roleColor: role?.color ?? null,
    extraPermissions: user.role === 'admin' ? extras : [],
    permissions: effectivePermissions(user.role, combinePermissions(role?.permissions ?? [], extras)),
    emailVerified: user.emailVerified !== false,
    joinedAt: user._id.getTimestamp(),
  }
}

export async function findUser(id: string): Promise<UserDoc> {
  if (!mongoose.isValidObjectId(id)) throw notFound('Account not found')
  const user = await User.findById(id)
  if (!user) throw notFound('Account not found')
  return user
}

/** Admin tools act on reader accounts only; staff accounts are managed by the super admin. */
async function findReader(id: string): Promise<UserDoc> {
  const user = await findUser(id)
  if (isAdminRole(user.role)) {
    throw forbidden('Staff accounts are managed on the Admins page by the super admin')
  }
  return user
}

/** Staff account the super admin is acting on. Nobody may act on their own account here. */
async function findStaff(admin: Admin, id: string): Promise<UserDoc> {
  const user = await findUser(id)
  if (!isAdminRole(user.role)) throw notFound('Admin account not found')
  if (String(user._id) === admin.id) {
    throw forbidden('You cannot change your own staff account here. Use Settings instead.')
  }
  return user
}

/** Refuses to leave the platform without an active super admin. */
export async function assertAnotherActiveSuperAdmin(excludingId: string) {
  const others = await User.countDocuments({
    _id: { $ne: excludingId },
    role: 'superadmin',
    status: { $ne: 'suspended' },
  })
  if (others === 0) throw forbidden('There must always be at least one active super admin')
}

export const signOutEverywhere = (user: UserDoc) => {
  user.tokenVersion = (user.tokenVersion ?? 0) + 1
}

/** Deletes an account and everything that points at it. */
async function deleteAccountCascade(user: UserDoc) {
  const id = String(user._id)

  // 1. Their stories, and any bookmarks of those stories.
  const ownPosts = await PostMessage.find({ creator: id }).select('_id')
  const ownPostIds = ownPosts.map((p) => String(p._id))
  if (ownPostIds.length > 0) {
    await PostMessage.deleteMany({ creator: id })
    await User.updateMany(
      { bookmarks: { $in: ownPostIds } },
      { $pull: { bookmarks: { $in: ownPostIds } } }
    )
  }

  // 2. Their likes, comments (and replies to those comments) on other stories.
  await PostMessage.updateMany({ likes: id }, { $pull: { likes: id } }, { timestamps: false })
  const commented = await PostMessage.find({ 'comments.creator': id })
  let commentsRemoved = 0
  for (const post of commented) {
    const removedIds = new Set(
      post.comments.filter((c) => c.creator === id).map((c) => String(c._id))
    )
    const before = post.comments.length
    post.comments = post.comments.filter(
      (c) => c.creator !== id && !(c.parentId && removedIds.has(c.parentId))
    ) as typeof post.comments
    commentsRemoved += before - post.comments.length
    await post.save({ timestamps: false })
  }

  // 3. Follow relationships, then the account itself.
  await User.updateMany({ following: id }, { $pull: { following: id } })
  await user.deleteOne()

  return { storiesDeleted: ownPostIds.length, commentsRemoved }
}

async function notifyAuthor(creatorId: string | undefined, subject: string, heading: string, body: string) {
  if (!creatorId || !mongoose.isValidObjectId(creatorId)) return
  const author = await User.findById(creatorId).select('name email')
  if (author) await sendModerationEmail(author.email, author.name, subject, heading, body)
}

/* -------------------------------------------------------------------------- */
/* session                                                                    */
/* -------------------------------------------------------------------------- */

// Compared against when the username does not exist, so a wrong username and a wrong
// password take about the same time and cannot be told apart.
const DUMMY_HASH = bcrypt.hashSync('neo-blogs-not-a-real-password', 12)
const GENERIC_FAILURE = 'Invalid username or password'

/** Admin sign-in. Deliberately vague about *why* it failed. */
export async function adminLogin(body: Body, ctx: RequestContext) {
  const username = text(body.username).toLowerCase()
  const password = typeof body.password === 'string' ? body.password : ''

  const user = username
    ? await User.findOne({ email: new RegExp(`^${escapeRegex(username)}$`, 'i') })
    : null

  const passwordOk = await bcrypt.compare(password, user?.password ?? DUMMY_HASH)

  if (!user || !passwordOk) {
    await recordAudit({ action: 'admin.login.failed', meta: { username: username.slice(0, 120) }, ...ctx })
    throw unauthorized(GENERIC_FAILURE)
  }

  if (!isAdminRole(user.role)) {
    await recordAudit({
      action: 'admin.login.denied',
      actorId: String(user._id),
      actorName: user.name,
      actorRole: user.role || 'user',
      ...ctx,
    })
    throw unauthorized(GENERIC_FAILURE)
  }

  if (user.status === 'suspended') {
    await recordAudit({
      action: 'admin.login.suspended',
      actorId: String(user._id),
      actorName: user.name,
      actorRole: user.role,
      ...ctx,
    })
  }

  // authResult refuses suspended accounts and issues the token.
  const result = authResult(user)
  await recordAudit({
    action: 'admin.login',
    actorId: String(user._id),
    actorName: user.name,
    actorRole: user.role,
    ...ctx,
  })
  return result
}

export function getAdminMe(admin: Admin) {
  return {
    id: admin.id,
    name: admin.name,
    role: admin.role,
    permissions: effectivePermissions(admin.role, admin.permissions),
  }
}

export async function getOverview(admin: Admin) {
  const now = new Date()
  const weekAgoSeconds = Math.floor((now.getTime() - 7 * 24 * 60 * 60 * 1000) / 1000)

  const [users, newUsers, suspended, published, drafts, scheduled, moderated, commentTotals, admins] =
    await Promise.all([
      User.countDocuments({ role: { $nin: ['admin', 'superadmin'] } }),
      User.countDocuments({
        role: { $nin: ['admin', 'superadmin'] },
        _id: { $gte: mongoose.Types.ObjectId.createFromTime(weekAgoSeconds) },
      }),
      User.countDocuments({ role: { $nin: ['admin', 'superadmin'] }, status: 'suspended' }),
      PostMessage.countDocuments(visibleFilter(now)),
      PostMessage.countDocuments({ status: 'draft' }),
      PostMessage.countDocuments({ status: 'scheduled', publishAt: { $gt: now } }),
      PostMessage.countDocuments({ 'moderation.at': { $exists: true } }),
      PostMessage.aggregate<{ total: number }>([
        { $group: { _id: null, total: { $sum: { $size: { $ifNull: ['$comments', []] } } } } },
      ]),
      admin.role === 'superadmin'
        ? User.countDocuments({ role: { $in: ['admin', 'superadmin'] } })
        : Promise.resolve(null),
    ])

  return {
    users,
    newUsersThisWeek: newUsers,
    suspendedUsers: suspended,
    posts: { published, drafts, scheduled, moderated },
    comments: commentTotals[0]?.total ?? 0,
    admins,
  }
}

/* -------------------------------------------------------------------------- */
/* users (readers)                                                            */
/* -------------------------------------------------------------------------- */

export async function listUsers(query: Record<string, unknown>) {
  const page = pageOf(query.page)
  const q = text(query.q)
  const status = text(query.status)

  const filter: Record<string, unknown> = { role: { $nin: ['admin', 'superadmin'] } }
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i')
    filter.$or = [{ name: rx }, { email: rx }]
  }
  if (status === 'suspended') filter.status = 'suspended'
  else if (status === 'active') filter.status = { $ne: 'suspended' }

  const [total, users] = await Promise.all([
    User.countDocuments(filter),
    User.find(filter)
      .sort({ _id: -1 })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE),
  ])

  const ids = users.map((u) => String(u._id))
  const counts = await PostMessage.aggregate<{ _id: string; n: number }>([
    { $match: { creator: { $in: ids } } },
    { $group: { _id: '$creator', n: { $sum: 1 } } },
  ])
  const byId = new Map(counts.map((c) => [c._id, c.n]))

  return {
    total,
    page,
    pageSize: PAGE_SIZE,
    results: users.map((u) => ({ ...adminView(u), postsCount: byId.get(String(u._id)) ?? 0 })),
  }
}

export async function setUserStatus(admin: Admin, id: string, body: Body, ctx: RequestContext) {
  const status = text(body.status)
  if (status !== 'active' && status !== 'suspended') throw badRequest('Status must be active or suspended')
  const user = await findReader(id)
  const reason = reasonOf(body, status === 'suspended')

  user.status = status
  if (status === 'suspended') signOutEverywhere(user)
  await user.save()

  await recordAudit({
    action: status === 'suspended' ? 'user.suspend' : 'user.unsuspend',
    targetType: 'user',
    targetId: id,
    meta: { name: user.name, email: user.email, reason },
    ...actor(admin, ctx),
  })
  return adminView(user)
}

/**
 * Emails the reader a reset link. The admin never sees or chooses the password,
 * so they cannot take over the account.
 */
export async function sendUserPasswordReset(admin: Admin, id: string, ctx: RequestContext) {
  const user = await findReader(id)
  const { token, hash } = createToken()
  await User.updateOne(
    { _id: user._id },
    {
      resetTokenHash: hash,
      resetTokenExpires: new Date(Date.now() + HOUR_MS),
      $inc: { tokenVersion: 1 },
    }
  )
  const sent = await sendPasswordResetEmail(user.email, user.name, token)

  await recordAudit({
    action: 'user.password_reset_sent',
    targetType: 'user',
    targetId: id,
    meta: { name: user.name, email: user.email, emailSent: sent },
    ...actor(admin, ctx),
  })
  return {
    emailSent: sent,
    message: sent
      ? `A reset link was emailed to ${user.email}. They have been signed out everywhere.`
      : isEmailConfigured()
      ? 'The reset email could not be sent. Check the server email settings.'
      : 'Email is not configured on the server, so the link was only printed to the server log. They have been signed out everywhere.',
  }
}

export async function deleteUser(admin: Admin, id: string, body: Body, ctx: RequestContext) {
  const user = await findReader(id)
  const reason = reasonOf(body, true)
  const summary = { name: user.name, email: user.email }
  const removed = await deleteAccountCascade(user)

  await recordAudit({
    action: 'user.delete',
    targetType: 'user',
    targetId: id,
    meta: { ...summary, ...removed, reason },
    ...actor(admin, ctx),
  })
  return { message: `Deleted ${summary.name}`, ...removed }
}

/* -------------------------------------------------------------------------- */
/* stories                                                                    */
/* -------------------------------------------------------------------------- */

export async function listPosts(query: Record<string, unknown>) {
  const page = pageOf(query.page)
  const q = text(query.q)
  const status = text(query.status)
  const now = new Date()

  const clauses: Record<string, unknown>[] = []
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i')
    clauses.push({ $or: [{ title: rx }, { name: rx }] })
  }
  if (status === 'published') clauses.push(visibleFilter(now))
  else if (status === 'draft') clauses.push({ status: 'draft' })
  else if (status === 'scheduled') clauses.push({ status: 'scheduled', publishAt: { $gt: now } })
  else if (status === 'moderated') clauses.push({ 'moderation.at': { $exists: true } })
  const match = clauses.length > 0 ? { $and: clauses } : {}

  const [total, rows] = await Promise.all([
    PostMessage.countDocuments(match),
    PostMessage.aggregate([
      { $match: match },
      { $sort: { createdAt: -1, _id: -1 } },
      { $skip: (page - 1) * PAGE_SIZE },
      { $limit: PAGE_SIZE },
      {
        $project: {
          title: 1,
          name: 1,
          creator: 1,
          tags: 1,
          selectedFile: 1,
          status: 1,
          publishAt: 1,
          createdAt: 1,
          updatedAt: 1,
          views: 1,
          moderation: 1,
          likesCount: { $size: { $ifNull: ['$likes', []] } },
          commentsCount: { $size: { $ifNull: ['$comments', []] } },
        },
      },
    ]),
  ])

  return {
    total,
    page,
    pageSize: PAGE_SIZE,
    results: rows.map((r) => ({ ...r, _id: String(r._id), status: effectiveStatus(r, now) })),
  }
}

async function findPost(id: string) {
  if (!mongoose.isValidObjectId(id)) throw notFound()
  const post = await PostMessage.findById(id)
  if (!post) throw notFound()
  return post
}

export async function unpublishPost(admin: Admin, id: string, body: Body, ctx: RequestContext) {
  const post = await findPost(id)
  const reason = reasonOf(body, true)
  const previousStatus = effectiveStatus(post.toObject())

  post.status = 'draft'
  post.publishAt = undefined
  post.moderation = { reason, by: admin.name, byId: admin.id, at: new Date(), previousStatus }
  await post.save({ timestamps: false })
  await User.updateMany({ bookmarks: id }, { $pull: { bookmarks: id } })

  await notifyAuthor(
    post.creator,
    'Your Neo Blogs story was unpublished',
    'A moderator unpublished your story',
    `your story "${post.title}" was unpublished by a moderator. Reason: ${reason}. It is still in your drafts.`
  )
  await recordAudit({
    action: 'post.unpublish',
    targetType: 'post',
    targetId: id,
    meta: { title: post.title, author: post.name, previousStatus, reason },
    ...actor(admin, ctx),
  })
  return { _id: id, status: 'draft', moderation: post.moderation }
}

export async function restorePost(admin: Admin, id: string, ctx: RequestContext) {
  const post = await findPost(id)
  if (!post.moderation?.at) throw badRequest('Only stories unpublished by a moderator can be restored')

  const previous = post.moderation
  // Back to how it was before the takedown (a scheduled story goes live, as its time was cleared).
  const restoredTo = previous.previousStatus === 'draft' ? 'draft' : 'published'
  post.status = restoredTo
  post.moderation = undefined
  await post.save({ timestamps: false })

  await notifyAuthor(
    post.creator,
    restoredTo === 'published' ? 'Your Neo Blogs story is live again' : 'Your Neo Blogs story was restored',
    'Your story was restored',
    restoredTo === 'published'
      ? `your story "${post.title}" was reviewed and is published again.`
      : `your story "${post.title}" was reviewed and is back in your drafts.`
  )
  await recordAudit({
    action: 'post.restore',
    targetType: 'post',
    targetId: id,
    meta: { title: post.title, author: post.name, originalReason: previous.reason },
    ...actor(admin, ctx),
  })
  return { _id: id, status: restoredTo }
}

export async function deletePost(admin: Admin, id: string, body: Body, ctx: RequestContext) {
  const post = await findPost(id)
  const reason = reasonOf(body, true)
  const summary = { title: post.title, author: post.name, creator: post.creator }

  await post.deleteOne()
  await User.updateMany({ bookmarks: id }, { $pull: { bookmarks: id } })

  await notifyAuthor(
    summary.creator,
    'Your Neo Blogs story was removed',
    'A moderator removed your story',
    `your story "${summary.title}" was permanently removed by a moderator. Reason: ${reason}.`
  )
  await recordAudit({
    action: 'post.delete',
    targetType: 'post',
    targetId: id,
    meta: { title: summary.title, author: summary.author, reason },
    ...actor(admin, ctx),
  })
  return { message: 'Story deleted' }
}

/* -------------------------------------------------------------------------- */
/* comments                                                                   */
/* -------------------------------------------------------------------------- */

export async function listComments(query: Record<string, unknown>) {
  const page = pageOf(query.page)
  const q = text(query.q)
  const commentMatch: Record<string, unknown> = q
    ? {
        $or: [
          { 'comments.comment': new RegExp(escapeRegex(q), 'i') },
          { 'comments.name': new RegExp(escapeRegex(q), 'i') },
        ],
      }
    : {}

  const base = [{ $unwind: '$comments' }, { $match: commentMatch }]
  const [countRows, rows] = await Promise.all([
    PostMessage.aggregate<{ n: number }>([...base, { $count: 'n' }]),
    PostMessage.aggregate([
      ...base,
      { $sort: { 'comments.createdAt': -1 } },
      { $skip: (page - 1) * PAGE_SIZE },
      { $limit: PAGE_SIZE },
      {
        $project: {
          _id: 0,
          postId: { $toString: '$_id' },
          postTitle: '$title',
          commentId: { $toString: '$comments._id' },
          creator: '$comments.creator',
          name: '$comments.name',
          comment: '$comments.comment',
          parentId: '$comments.parentId',
          createdAt: '$comments.createdAt',
        },
      },
    ]),
  ])

  return { total: countRows[0]?.n ?? 0, page, pageSize: PAGE_SIZE, results: rows }
}

export async function deleteComment(
  admin: Admin,
  postId: string,
  commentId: string,
  body: Body,
  ctx: RequestContext
) {
  const post = await findPost(postId)
  const target = post.comments.find((c) => String(c._id) === commentId)
  if (!target) throw notFound('Comment not found')
  const reason = reasonOf(body)

  const before = post.comments.length
  post.comments = post.comments.filter(
    (c) => String(c._id) !== commentId && c.parentId !== commentId
  ) as typeof post.comments
  await post.save({ timestamps: false })

  await recordAudit({
    action: 'comment.delete',
    targetType: 'comment',
    targetId: commentId,
    meta: {
      postId,
      postTitle: post.title,
      author: target.name,
      excerpt: (target.comment || '').slice(0, 140),
      removed: before - post.comments.length,
      reason,
    },
    ...actor(admin, ctx),
  })
  return { removed: before - post.comments.length }
}

/* -------------------------------------------------------------------------- */
/* staff accounts (super admin only)                                          */
/* -------------------------------------------------------------------------- */

/** A role id from a request body: null clears it, an unknown id is rejected. */
export async function resolveRoleId(value: unknown): Promise<string | null> {
  if (value === null || value === undefined || value === '') return null
  if (typeof value !== 'string' || !mongoose.isValidObjectId(value) || !(await Role.exists({ _id: value }))) {
    throw badRequest('That role does not exist')
  }
  return value
}

export async function listAdmins() {
  const admins = await User.find({ role: { $in: ['admin', 'superadmin'] } }).sort({ role: -1, _id: 1 })
  const roles = await loadRoleMap(admins.map((a) => a.roleId))
  return { results: admins.map((a) => adminView(a, roles)), grantable: GRANTABLE_PERMISSIONS }
}

export async function createAdmin(admin: Admin, body: Body, ctx: RequestContext) {
  const username = text(body.username).toLowerCase()
  const name = text(body.name)
  const password = typeof body.password === 'string' ? body.password : ''
  const role = body.role === 'superadmin' ? 'superadmin' : 'admin'
  const permissions = role === 'admin' ? cleanPermissions(body.permissions) : []
  const roleId = role === 'admin' ? await resolveRoleId(body.roleId) : null

  if (!/^[^\s]{3,120}$/.test(username)) throw badRequest('Username must be 3-120 characters with no spaces')
  if (!name || name.length > 60) throw badRequest('Please enter a display name (up to 60 characters)')
  if (password.length < MIN_ADMIN_PASSWORD) {
    throw badRequest(`Admin passwords must be at least ${MIN_ADMIN_PASSWORD} characters`)
  }
  if (await User.exists({ email: new RegExp(`^${escapeRegex(username)}$`, 'i') })) {
    throw conflict('That username is already taken')
  }

  const created = await User.create({
    name,
    email: username,
    password: await bcrypt.hash(password, 12),
    role,
    roleId: roleId ?? undefined,
    permissions,
    status: 'active',
    emailVerified: true,
    hasPassword: true,
  })

  const roles = await loadRoleMap([roleId ?? undefined])
  await recordAudit({
    action: 'admin.create',
    targetType: 'admin',
    targetId: String(created._id),
    meta: { username, name, role, roleName: roleId ? roles.get(roleId)?.name : undefined, permissions },
    ...actor(admin, ctx),
  })
  return adminView(created, roles)
}

export async function setAdminPermissions(admin: Admin, id: string, body: Body, ctx: RequestContext) {
  const user = await findStaff(admin, id)
  if (user.role === 'superadmin') throw badRequest('A super admin always has every permission')

  const before = user.permissions || []
  user.permissions = cleanPermissions(body.permissions)
  await user.save()

  await recordAudit({
    action: 'admin.permissions',
    targetType: 'admin',
    targetId: id,
    meta: { name: user.name, before, after: user.permissions },
    ...actor(admin, ctx),
  })
  return adminView(user)
}

export async function setAdminRole(admin: Admin, id: string, body: Body, ctx: RequestContext) {
  const role = text(body.role)
  if (role !== 'user' && role !== 'admin' && role !== 'superadmin') {
    throw badRequest('Role must be user, admin or superadmin')
  }
  const user = await findStaff(admin, id)
  const before = user.role
  if (before === role) return adminView(user)
  if (before === 'superadmin') await assertAnotherActiveSuperAdmin(id)

  user.role = role === 'user' ? undefined : role
  if (role !== 'admin') {
    user.permissions = []
    user.roleId = undefined
  }
  // Losing powers takes effect immediately.
  if (role === 'user' || before === 'superadmin') signOutEverywhere(user)
  await user.save()

  await recordAudit({
    action: 'admin.role',
    targetType: 'admin',
    targetId: id,
    meta: { name: user.name, before, after: role },
    ...actor(admin, ctx),
  })
  return adminView(user)
}

export async function setAdminStatus(admin: Admin, id: string, body: Body, ctx: RequestContext) {
  const status = text(body.status)
  if (status !== 'active' && status !== 'suspended') throw badRequest('Status must be active or suspended')
  const user = await findStaff(admin, id)
  if (status === 'suspended' && user.role === 'superadmin') await assertAnotherActiveSuperAdmin(id)

  user.status = status
  if (status === 'suspended') signOutEverywhere(user)
  await user.save()

  await recordAudit({
    action: status === 'suspended' ? 'admin.suspend' : 'admin.unsuspend',
    targetType: 'admin',
    targetId: id,
    meta: { name: user.name, reason: reasonOf(body) },
    ...actor(admin, ctx),
  })
  return adminView(user)
}

/** Staff usernames are often not real inboxes, so the super admin sets a new password directly. */
export async function setAdminPassword(admin: Admin, id: string, body: Body, ctx: RequestContext) {
  const password = typeof body.password === 'string' ? body.password : ''
  if (password.length < MIN_ADMIN_PASSWORD) {
    throw badRequest(`Admin passwords must be at least ${MIN_ADMIN_PASSWORD} characters`)
  }
  const user = await findStaff(admin, id)
  user.password = await bcrypt.hash(password, 12)
  user.hasPassword = true
  signOutEverywhere(user)
  await user.save()

  await recordAudit({
    action: 'admin.password_set',
    targetType: 'admin',
    targetId: id,
    meta: { name: user.name },
    ...actor(admin, ctx),
  })
  return { message: `Password updated for ${user.name}. They have been signed out everywhere.` }
}

export async function deleteAdmin(admin: Admin, id: string, ctx: RequestContext) {
  const user = await findStaff(admin, id)
  if (user.role === 'superadmin') await assertAnotherActiveSuperAdmin(id)
  const summary = { name: user.name, username: user.email, role: user.role }
  const removed = await deleteAccountCascade(user)

  await recordAudit({
    action: 'admin.delete',
    targetType: 'admin',
    targetId: id,
    meta: { ...summary, ...removed },
    ...actor(admin, ctx),
  })
  return { message: `Deleted ${summary.name}` }
}

/* -------------------------------------------------------------------------- */
/* audit log (super admin only)                                               */
/* -------------------------------------------------------------------------- */

function auditFilter(query: Record<string, unknown>) {
  const filter: Record<string, unknown> = {}
  const action = text(query.action)
  const q = text(query.q)
  if (action) filter.action = action
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i')
    filter.$or = [{ actorName: rx }, { 'meta.name': rx }, { 'meta.title': rx }, { 'meta.username': rx }, { 'meta.email': rx }]
  }
  const from = text(query.from) ? new Date(text(query.from)) : undefined
  const to = text(query.to) ? new Date(text(query.to)) : undefined
  const range: Record<string, Date> = {}
  if (from && !Number.isNaN(from.getTime())) range.$gte = from
  if (to && !Number.isNaN(to.getTime())) range.$lte = to
  if (Object.keys(range).length > 0) filter.createdAt = range
  return filter
}

export async function listAudit(query: Record<string, unknown>) {
  const page = pageOf(query.page)
  const filter = auditFilter(query)
  const [total, results, actions] = await Promise.all([
    AuditLog.countDocuments(filter),
    AuditLog.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .lean(),
    AuditLog.distinct('action'),
  ])
  return { total, page, pageSize: PAGE_SIZE, results, actions: actions.sort() }
}

function csvCell(value: unknown): string {
  const s = value === undefined || value === null ? '' : typeof value === 'string' ? value : JSON.stringify(value)
  // Prefix formula-like values so spreadsheets do not execute them.
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s
  return `"${safe.replace(/"/g, '""')}"`
}

export async function exportAuditCsv(admin: Admin, query: Record<string, unknown>, ctx: RequestContext) {
  const rows = await AuditLog.find(auditFilter(query)).sort({ createdAt: -1 }).limit(10000).lean()
  const header = ['time', 'action', 'actor', 'actorRole', 'targetType', 'targetId', 'details', 'ip']
  const lines = rows.map((r) =>
    [
      new Date(r.createdAt).toISOString(),
      r.action,
      r.actorName,
      r.actorRole,
      r.targetType,
      r.targetId,
      r.meta,
      r.ip,
    ]
      .map(csvCell)
      .join(',')
  )
  await recordAudit({ action: 'audit.export', meta: { rows: rows.length }, ...actor(admin, ctx) })
  return [header.join(','), ...lines].join('\n')
}
