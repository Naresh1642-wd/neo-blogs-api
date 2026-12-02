/**
 * Account operations: auth, profiles, bookmarks and follows. Knows nothing about
 * Express. Failures are thrown as HttpError.
 */
import bcrypt from 'bcryptjs'
import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'

import PostMessage from '../models/postMessage.js'
import User from '../models/user.js'
import { HttpError, badRequest, forbidden, notFound, unauthorized } from '../utils/errors.js'
import { effectivePermissions, normalizeRole } from '../utils/permissions.js'
import { sendPasswordResetEmail, sendVerificationEmail } from '../utils/mailer.js'
import {
  buildFeedFilter,
  effectiveStatus,
  escapeRegex,
  isValidEmail,
} from '../utils/postRules.js'
import { HOUR_MS, createToken, hashToken } from '../utils/tokens.js'

const MIN_PASSWORD_LENGTH = 6
const MAX_NAME_LENGTH = 60
const MAX_BIO_LENGTH = 280

type UserDoc = InstanceType<typeof User>
type Body = Record<string, unknown>

/* -------------------------------------------------------------------------- */
/* helpers                                                                    */
/* -------------------------------------------------------------------------- */

/** Public-safe shape sent to the client. Never includes password or tokens. */
export function sanitizeUser(user: UserDoc) {
  return {
    _id: String(user._id),
    name: user.name,
    email: user.email,
    bio: user.bio || '',
    avatar: user.avatar || '',
    emailVerified: user.emailVerified !== false,
    hasPassword: user.hasPassword !== false,
    bookmarks: user.bookmarks || [],
    following: user.following || [],
    role: normalizeRole(user.role),
    permissions: effectivePermissions(user.role, user.permissions || []),
  }
}

/** Issues a session for every sign-in route (password, social, admin). Refuses suspended accounts. */
export function authResult(user: UserDoc) {
  if (user.status === 'suspended') throw forbidden('This account has been suspended')
  const secret = process.env.JWT_SECRET_KEY
  if (!secret) throw new HttpError(500, 'Server configuration error')
  // `tv` ties the token to the account's tokenVersion so it can be revoked server-side.
  const token = jwt.sign(
    { email: user.email, id: user._id, tv: user.tokenVersion ?? 0 },
    secret,
    { expiresIn: '1hr' }
  )
  return { result: sanitizeUser(user), token }
}

/** Case-insensitive exact match so legacy mixed-case emails still resolve. */
function findUserByEmail(email: string) {
  return User.findOne({ email: new RegExp(`^${escapeRegex(email)}$`, 'i') })
}

const cleanEmail = (value: unknown): string =>
  typeof value === 'string' ? value.trim().toLowerCase() : ''
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

function assertPassword(password: string, confirm?: string) {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw badRequest(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`)
  }
  if (confirm !== undefined && password !== confirm) throw badRequest('Passwords Do Not Match!')
}

async function loadUser(userId: string): Promise<UserDoc> {
  const user = await User.findById(userId)
  if (!user) throw unauthorized('Account no longer exists')
  return user
}

async function startEmailVerification(user: UserDoc): Promise<void> {
  const { token, hash } = createToken()
  await User.updateOne(
    { _id: user._id },
    { verifyTokenHash: hash, verifyTokenExpires: new Date(Date.now() + 24 * HOUR_MS) }
  )
  await sendVerificationEmail(user.email, user.name, token)
}

/* -------------------------------------------------------------------------- */
/* email + password                                                           */
/* -------------------------------------------------------------------------- */

export async function signIn(body: Body) {
  const email = cleanEmail(body.email)
  const password = text(body.password)

  const user = email ? await findUserByEmail(email) : null
  if (!user) throw notFound('User Does Not Exist')

  if (!(await bcrypt.compare(password, user.password))) throw badRequest('Invalid Credentials')
  return authResult(user)
}

export async function signUp(body: Body) {
  const name = text(body.name).trim()
  const email = cleanEmail(body.email)
  const password = text(body.password)
  const confirmPassword = text(body.confirmPassword)

  if (!name || name.length > MAX_NAME_LENGTH) throw badRequest('Please enter your name')
  if (!isValidEmail(email)) throw badRequest('Please enter a valid email address')
  assertPassword(password, confirmPassword)
  if (await findUserByEmail(email)) throw badRequest('User Already Exists!')

  const user = await User.create({
    email,
    name,
    password: await bcrypt.hash(password, 12),
    emailVerified: false,
    hasPassword: true,
  })

  await startEmailVerification(user)
  return authResult(user)
}

export async function verifyEmail(body: Body) {
  const token = text(body.token)
  if (!token) throw badRequest('Verification token is missing')

  const user = await User.findOne({
    verifyTokenHash: hashToken(token),
    verifyTokenExpires: { $gt: new Date() },
  })
  if (!user) throw badRequest('This verification link is invalid or has expired')

  user.emailVerified = true
  await user.save()
  await User.updateOne({ _id: user._id }, { $unset: { verifyTokenHash: 1, verifyTokenExpires: 1 } })
  return { message: 'Email verified', result: sanitizeUser(user) }
}

export async function resendVerification(userId: string) {
  const user = await loadUser(userId)
  if (user.emailVerified !== false) return { message: 'Your email is already verified' }
  await startEmailVerification(user)
  return { message: 'Verification email sent' }
}

export async function forgotPassword(body: Body) {
  const email = cleanEmail(body.email)
  // Identical response whether or not the account exists, to avoid leaking users.
  const generic = { message: 'If an account exists for that email, a reset link is on its way.' }
  if (!isValidEmail(email)) return generic

  const user = await findUserByEmail(email)
  if (!user) return generic

  const { token, hash } = createToken()
  await User.updateOne(
    { _id: user._id },
    { resetTokenHash: hash, resetTokenExpires: new Date(Date.now() + HOUR_MS) }
  )
  await sendPasswordResetEmail(user.email, user.name, token)
  return generic
}

export async function resetPassword(body: Body) {
  const token = text(body.token)
  const password = text(body.password)
  assertPassword(password, text(body.confirmPassword))

  const user = token
    ? await User.findOne({
        resetTokenHash: hashToken(token),
        resetTokenExpires: { $gt: new Date() },
      })
    : null
  if (!user) throw badRequest('This reset link is invalid or has expired')

  user.password = await bcrypt.hash(password, 12)
  user.hasPassword = true
  user.emailVerified = true // they just proved they control the inbox
  user.tokenVersion = (user.tokenVersion ?? 0) + 1 // sign out any other sessions
  await user.save()
  await User.updateOne({ _id: user._id }, { $unset: { resetTokenHash: 1, resetTokenExpires: 1 } })
  return { message: 'Password updated. You can now sign in.' }
}

/* -------------------------------------------------------------------------- */
/* social login                                                               */
/* -------------------------------------------------------------------------- */

interface SocialProfile {
  provider: 'google' | 'github'
  providerId: string
  email: string
  name: string
  avatar?: string
}

async function findOrCreateSocialUser(p: SocialProfile): Promise<UserDoc> {
  const idField = p.provider === 'google' ? 'googleId' : 'githubId'

  const byProvider = await User.findOne({ [idField]: p.providerId })
  if (byProvider) return byProvider

  // The provider confirmed this email, so it is safe to attach to an existing account.
  const byEmail = await findUserByEmail(p.email)
  if (byEmail) {
    byEmail.set(idField, p.providerId)
    byEmail.emailVerified = true
    if (!byEmail.avatar && p.avatar) byEmail.avatar = p.avatar
    await byEmail.save()
    return byEmail
  }

  return User.create({
    name: p.name.slice(0, MAX_NAME_LENGTH) || p.email.split('@')[0],
    email: p.email.toLowerCase(),
    // Random, unguessable password; the user can set a real one via reset.
    password: await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10),
    hasPassword: false,
    emailVerified: true,
    avatar: p.avatar || '',
    [idField]: p.providerId,
  })
}

interface GoogleTokenInfo {
  aud?: string
  sub?: string
  email?: string
  email_verified?: string | boolean
  name?: string
  picture?: string
}

export async function googleSignIn(body: Body) {
  const clientId = process.env.GOOGLE_CLIENT_ID
  if (!clientId) throw new HttpError(501, 'Google sign-in is not configured')
  const credential = text(body.credential)
  if (!credential) throw badRequest('Missing Google credential')

  const response = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
  )
  if (!response.ok) throw unauthorized('Google sign-in failed')

  const info = (await response.json()) as GoogleTokenInfo
  const verified = info.email_verified === true || info.email_verified === 'true'
  if (info.aud !== clientId || !info.sub || !info.email || !verified) {
    throw unauthorized('Google sign-in failed')
  }

  return authResult(
    await findOrCreateSocialUser({
      provider: 'google',
      providerId: info.sub,
      email: info.email,
      name: info.name || info.email.split('@')[0],
      avatar: info.picture,
    })
  )
}

interface GithubUser {
  id?: number
  login?: string
  name?: string | null
  avatar_url?: string
}

interface GithubEmail {
  email: string
  primary: boolean
  verified: boolean
}

export async function githubSignIn(body: Body) {
  const clientId = process.env.GITHUB_CLIENT_ID
  const clientSecret = process.env.GITHUB_CLIENT_SECRET
  if (!clientId || !clientSecret) throw new HttpError(501, 'GitHub sign-in is not configured')
  const code = text(body.code)
  if (!code) throw badRequest('Missing GitHub code')

  const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
  })
  const tokenJson = (await tokenRes.json()) as { access_token?: string }
  if (!tokenJson.access_token) throw unauthorized('GitHub sign-in failed')

  const headers = {
    Authorization: `Bearer ${tokenJson.access_token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'neo-blogs',
  }
  const [profileRes, emailsRes] = await Promise.all([
    fetch('https://api.github.com/user', { headers }),
    fetch('https://api.github.com/user/emails', { headers }),
  ])
  if (!profileRes.ok || !emailsRes.ok) throw unauthorized('GitHub sign-in failed')

  const profile = (await profileRes.json()) as GithubUser
  const emails = (await emailsRes.json()) as GithubEmail[]
  const best = emails.find((e) => e.primary && e.verified) || emails.find((e) => e.verified)
  if (!profile.id || !best) {
    throw unauthorized('Your GitHub account needs a verified email address')
  }

  return authResult(
    await findOrCreateSocialUser({
      provider: 'github',
      providerId: String(profile.id),
      email: best.email,
      name: profile.name || profile.login || best.email.split('@')[0],
      avatar: profile.avatar_url,
    })
  )
}

/* -------------------------------------------------------------------------- */
/* current user                                                               */
/* -------------------------------------------------------------------------- */

export async function getMe(userId: string) {
  return { result: sanitizeUser(await loadUser(userId)) }
}

export async function updateMe(userId: string, body: Body) {
  const user = await loadUser(userId)
  let nameChanged = false

  if (body.name !== undefined) {
    const name = text(body.name).trim()
    if (!name || name.length > MAX_NAME_LENGTH) {
      throw badRequest(`Name must be 1-${MAX_NAME_LENGTH} characters`)
    }
    nameChanged = name !== user.name
    user.name = name
  }

  if (body.bio !== undefined) {
    const bio = text(body.bio).trim()
    if (bio.length > MAX_BIO_LENGTH) {
      throw badRequest(`Bio is limited to ${MAX_BIO_LENGTH} characters`)
    }
    user.bio = bio
  }

  if (body.avatar !== undefined) {
    const avatar = text(body.avatar).trim()
    if (avatar && (!/^https:\/\//i.test(avatar) || avatar.length > 500)) {
      throw badRequest('Avatar must be a secure image URL')
    }
    user.avatar = avatar
  }

  await user.save()

  if (nameChanged) {
    const id = String(user._id)
    // Names are denormalised onto posts and comments, so keep them in sync.
    await PostMessage.updateMany({ creator: id }, { $set: { name: user.name } }, { timestamps: false })
    await PostMessage.updateMany(
      { 'comments.creator': id },
      { $set: { 'comments.$[c].name': user.name } },
      { arrayFilters: [{ 'c.creator': id }], timestamps: false }
    )
  }

  return { result: sanitizeUser(user) }
}

export async function changePassword(userId: string, body: Body) {
  const user = await loadUser(userId)
  const currentPassword = text(body.currentPassword)
  const newPassword = text(body.newPassword)

  assertPassword(newPassword)

  // Social-login accounts have no known password yet, so there is nothing to check.
  if (user.hasPassword !== false && !(await bcrypt.compare(currentPassword, user.password))) {
    throw badRequest('Current password is incorrect')
  }

  user.password = await bcrypt.hash(newPassword, 12)
  user.hasPassword = true
  await user.save()
  return { message: 'Password updated', result: sanitizeUser(user) }
}

/* -------------------------------------------------------------------------- */
/* bookmarks                                                                  */
/* -------------------------------------------------------------------------- */

export async function toggleBookmark(userId: string, postId: string) {
  const user = await User.findById(userId).select('bookmarks')
  if (!user) throw unauthorized('Account no longer exists')

  const saved = user.bookmarks.includes(postId)
  if (!saved) {
    if (!mongoose.isValidObjectId(postId)) throw notFound()
    const post = await PostMessage.findById(postId)
    if (!post || effectiveStatus(post.toObject()) !== 'published') throw notFound()
  }

  const updated = await User.findByIdAndUpdate(
    user._id,
    saved ? { $pull: { bookmarks: postId } } : { $addToSet: { bookmarks: postId } },
    { new: true }
  ).select('bookmarks')

  return { bookmarks: updated?.bookmarks ?? [], saved: !saved }
}

export async function getBookmarks(userId: string) {
  const user = await User.findById(userId).select('bookmarks')
  if (!user) throw unauthorized('Account no longer exists')

  const ids = [...user.bookmarks].reverse().filter((id) => mongoose.isValidObjectId(id))
  const docs = await PostMessage.find({ _id: { $in: ids } })
  const byId = new Map(docs.map((d) => [String(d._id), d]))

  const results = ids
    .map((id) => byId.get(id))
    .filter((d): d is NonNullable<typeof d> => Boolean(d))
    .filter((d) => effectiveStatus(d.toObject()) === 'published')
    .map((d) => {
      const { __v, ...rest } = d.toObject() as unknown as Record<string, unknown>
      return rest
    })

  return { results }
}

/* -------------------------------------------------------------------------- */
/* follow + profiles                                                          */
/* -------------------------------------------------------------------------- */

export async function toggleFollow(userId: string, targetId: string) {
  if (!mongoose.isValidObjectId(targetId)) throw notFound('Author not found')
  if (targetId === userId) throw badRequest('You cannot follow yourself')

  const [me, target] = await Promise.all([
    User.findById(userId).select('following'),
    User.exists({ _id: targetId }),
  ])
  if (!me) throw unauthorized('Account no longer exists')
  if (!target) throw notFound('Author not found')

  const following = me.following.includes(targetId)
  const updated = await User.findByIdAndUpdate(
    me._id,
    following ? { $pull: { following: targetId } } : { $addToSet: { following: targetId } },
    { new: true }
  ).select('following')

  const followersCount = await User.countDocuments({ following: targetId })
  return { following: updated?.following ?? [], isFollowing: !following, followersCount }
}

export async function getProfile(id: string, viewerId?: string) {
  if (!mongoose.isValidObjectId(id)) throw notFound('Author not found')

  const user = await User.findById(id).select('name bio avatar following')
  if (!user) throw notFound('Author not found')

  const [followersCount, totals, me] = await Promise.all([
    User.countDocuments({ following: id }),
    PostMessage.aggregate<{ posts: number; likes: number; views: number }>([
      { $match: buildFeedFilter({ authors: [id] }) },
      {
        $group: {
          _id: null,
          posts: { $sum: 1 },
          likes: { $sum: { $size: { $ifNull: ['$likes', []] } } },
          views: { $sum: { $ifNull: ['$views', 0] } },
        },
      },
    ]),
    viewerId ? User.findById(viewerId).select('following') : null,
  ])

  const t = totals[0] ?? { posts: 0, likes: 0, views: 0 }
  return {
    user: {
      _id: String(user._id),
      name: user.name,
      bio: user.bio || '',
      avatar: user.avatar || '',
      joinedAt: user._id.getTimestamp(),
      followersCount,
      followingCount: user.following.length,
      postsCount: t.posts,
      totalLikes: t.likes,
      totalViews: t.views,
    },
    isFollowing: Boolean(me?.following.includes(id)),
  }
}
