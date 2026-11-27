/** Public data for share pages and the sitemap. */
import mongoose from 'mongoose'

import PostMessage from '../models/postMessage.js'
import { effectiveStatus, visibleFilter } from '../utils/postRules.js'

/** The story for a share link, or null if it does not exist or is not public. */
export async function findShareablePost(id: string) {
  const post = mongoose.isValidObjectId(id) ? await PostMessage.findById(id) : null
  if (!post || effectiveStatus(post.toObject()) !== 'published') return null
  return post
}

export async function listSitemapEntries() {
  const [posts, tags] = await Promise.all([
    PostMessage.find(visibleFilter()).select('updatedAt createdAt').sort({ createdAt: -1 }).limit(5000),
    PostMessage.distinct('tags', visibleFilter()),
  ])

  return {
    posts: posts.map((p) => ({
      id: String(p._id),
      lastModified: new Date(p.updatedAt || p.createdAt),
    })),
    tags: tags.filter((t): t is string => typeof t === 'string' && t.trim() !== '').map((t) => t.trim()),
  }
}
