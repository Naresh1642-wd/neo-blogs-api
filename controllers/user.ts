/**
 * HTTP layer for accounts: read the request, call the service, send the response.
 * No database access or business rules here; see services/userService.ts.
 */
import type { Request } from 'express'

import * as users from '../services/userService.js'
import { asyncHandler } from '../utils/http.js'

const body = (req: Request) => (req.body ?? {}) as Record<string, unknown>
const me = (req: Request) => req.userId as string

// Authentication
export const signIn = asyncHandler(async (req, res) => {
  res.json(await users.signIn(body(req)))
})
export const signUp = asyncHandler(async (req, res) => {
  res.json(await users.signUp(body(req)))
})
export const googleSignIn = asyncHandler(async (req, res) => {
  res.json(await users.googleSignIn(body(req)))
})
export const githubSignIn = asyncHandler(async (req, res) => {
  res.json(await users.githubSignIn(body(req)))
})

// Email verification and password recovery
export const verifyEmail = asyncHandler(async (req, res) => {
  res.json(await users.verifyEmail(body(req)))
})
export const resendVerification = asyncHandler(async (req, res) => {
  res.json(await users.resendVerification(me(req)))
})
export const forgotPassword = asyncHandler(async (req, res) => {
  res.json(await users.forgotPassword(body(req)))
})
export const resetPassword = asyncHandler(async (req, res) => {
  res.json(await users.resetPassword(body(req)))
})

// Current user
export const getMe = asyncHandler(async (req, res) => {
  res.json(await users.getMe(me(req)))
})
export const updateMe = asyncHandler(async (req, res) => {
  res.json(await users.updateMe(me(req), body(req)))
})
export const changePassword = asyncHandler(async (req, res) => {
  res.json(await users.changePassword(me(req), body(req)))
})

// Bookmarks
export const toggleBookmark = asyncHandler<{ postId: string }>(async (req, res) => {
  res.json(await users.toggleBookmark(me(req), req.params.postId))
})
export const getBookmarks = asyncHandler(async (req, res) => {
  res.json(await users.getBookmarks(me(req)))
})

// Follows and public profiles
export const toggleFollow = asyncHandler<{ id: string }>(async (req, res) => {
  res.json(await users.toggleFollow(me(req), req.params.id))
})
export const getProfile = asyncHandler<{ id: string }>(async (req, res) => {
  res.json(await users.getProfile(req.params.id, req.userId))
})
