import express from 'express'

import {
  getPosts,
  createPost,
  getPostsBySearch,
  getPost,
  getRelated,
  getTrending,
  getTags,
  getSuggestions,
  getMyPosts,
  recordView,
  updatePost,
  deletePost,
  toggleLike,
  addComment,
  deleteComment,
} from '../controllers/posts.js'
import auth, { optionalAuth } from '../middleware/auth.js'

const router = express.Router()

// Fixed paths must be registered before '/:id'.
router.get('/', optionalAuth, getPosts)
router.get('/search', optionalAuth, getPostsBySearch)
router.get('/suggest', getSuggestions)
router.get('/trending', getTrending)
router.get('/tags', getTags)
router.get('/mine', auth, getMyPosts)
router.post('/', auth, createPost)

router.get('/:id', optionalAuth, getPost)
router.get('/:id/related', optionalAuth, getRelated)
router.post('/:id/view', optionalAuth, recordView)
router.patch('/:id/like', auth, toggleLike)
router.post('/:id/comments', auth, addComment)
router.delete('/:id/comments/:commentId', auth, deleteComment)
router.patch('/:id', auth, updatePost)
router.delete('/:id', auth, deletePost)

export default router
