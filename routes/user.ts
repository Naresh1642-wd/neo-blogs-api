import express from 'express'

import {
  signIn,
  signUp,
  verifyEmail,
  resendVerification,
  forgotPassword,
  resetPassword,
  googleSignIn,
  githubSignIn,
  getMe,
  updateMe,
  changePassword,
  toggleBookmark,
  getBookmarks,
  toggleFollow,
  getProfile,
} from '../controllers/user.js'
import auth, { optionalAuth } from '../middleware/auth.js'
import { rateLimit } from '../utils/rateLimit.js'

const router = express.Router()

const FIFTEEN_MIN = 15 * 60 * 1000
const emailLimiter = rateLimit(5, FIFTEEN_MIN)
const authLimiter = rateLimit(30, FIFTEEN_MIN)

router.post('/signin', authLimiter, signIn)
router.post('/signup', authLimiter, signUp)
router.post('/google', authLimiter, googleSignIn)
router.post('/github', authLimiter, githubSignIn)

router.post('/verify-email', authLimiter, verifyEmail)
router.post('/resend-verification', auth, emailLimiter, resendVerification)
router.post('/forgot-password', emailLimiter, forgotPassword)
router.post('/reset-password', authLimiter, resetPassword)

router.get('/me', auth, getMe)
router.patch('/me', auth, updateMe)
router.patch('/me/password', auth, authLimiter, changePassword)

router.get('/bookmarks', auth, getBookmarks)
router.post('/bookmarks/:postId', auth, toggleBookmark)

router.get('/:id/profile', optionalAuth, getProfile)
router.post('/:id/follow', auth, toggleFollow)

export default router
