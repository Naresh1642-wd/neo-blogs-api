/**
 * Post operations: queries, writes and business rules. Knows nothing about
 * Express. Failures are thrown as HttpError.
 */
import mongoose from 'mongoose'

import PostMessage from '../models/postMessage.js'
import User from '../models/user.js'
import { badRequest, forbidden, notFound, unauthorized } from '../utils/errors.js'
import { isEmailConfigured } from '../utils/mailer.js'
import {
  MAX_COMMENT_LENGTH,
  MAX_TITLE_LENGTH,
  buildFeedFilter,
  effectiveStatus,
  escapeRegex,
  normalizeTags,
  parseDate,
  parseStatus,
  resolvePublishState,
  sortStage,
  stripHtml,
  visibleFilter,
  type FeedSort,
} from '../utils/postRules.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type PlainPost = Record<string, any>

export interface FeedQuery {
  page: number
  limit: number
  q?: string
  tags: string[]
  sort: FeedSort
  range?: Date
  feed?: string
  author?: string
}

/* -------------------------------------------------------------------------- */
/* helpers                                                                    */
/* -------------------------------------------------------------------------- */

function serialize(doc: unknown, now = new Date()): PlainPost {
  const obj: PlainPost =
    doc && typeof (doc as { toObject?: unknown }).toObject === 'function'
      ? (doc as { toObject: () => PlainPost }).toObject()
      : { ...(doc as PlainPost) }
  delete obj.plainText
  delete obj.__v
  obj.status = effectiveStatus(obj, now)
  return obj
}

/** Adds `authorAvatar` to each post using a single user query. */
async function withAuthorAvatars(posts: PlainPost[]): Promise<PlainPost[]> {
  const ids = [
    ...new Set(
      posts
        .map((p) => p.creator as string | undefined)
        .filter((id): id is string => Boolean(id) && mongoose.isValidObjectId(id))
    ),
  ]
  if (ids.length === 0) return posts
  const users = await User.find({ _id: { $in: ids } }).select('avatar')
  const avatarById = new Map(users.map((u) => [String(u._id), u.avatar || '']))
  return posts.map((p) => ({ ...p, authorAvatar: avatarById.get(p.creator) || '' }))
}

async function withAuthorAvatar(post: unknown): Promise<PlainPost> {
  const [withAvatar] = await withAuthorAvatars([serialize(post)])
  return withAvatar
}

async function allVisibleTags(): Promise<string[]> {
  const raw = await PostMessage.distinct('tags', visibleFilter())
  const seen = new Set<string>()
  const tags: string[] = []
  for (const t of raw) {
    const clean = typeof t === 'string' ? t.trim() : ''
    if (!clean || seen.has(clean.toLowerCase())) continue
    seen.add(clean.toLowerCase())
    tags.push(clean)
  }
  return tags.sort((a, b) => a.localeCompare(b))
}

let backfillPromise: Promise<void> | null = null
/** One-time fill of `plainText` for posts created before search indexed content. */
function ensurePlainText(): Promise<void> {
  if (!backfillPromise) {
    backfillPromise = (async () => {
      const docs = await PostMessage.find({ plainText: { $exists: false } }).select('message')
      if (docs.length === 0) return
      await PostMessage.bulkWrite(
        docs.map((d) => ({
          updateOne: {
            filter: { _id: d._id },
            update: { $set: { plainText: stripHtml(d.message || '') } },
            timestamps: false,
          },
        }))
      )
    })().catch((error) => {
      backfillPromise = null
      console.error('[posts] plainText backfill failed', error)
    })
  }
  return backfillPromise
}

/** A post the viewer may see: public, or the viewer's own draft. Throws 404 otherwise. */
async function loadAccessiblePost(id: string, userId?: string) {
  if (!mongoose.isValidObjectId(id)) throw notFound()
  const post = await PostMessage.findById(id)
  if (!post) throw notFound()
  const isOwner = Boolean(userId) && post.creator === userId
  const live = effectiveStatus(post.toObject()) === 'published'
  if (!isOwner && !live) throw notFound()
  return post
}

async function loadOwnedPost(id: string, userId: string, action: 'edit' | 'delete') {
  if (!mongoose.isValidObjectId(id)) throw notFound()
  const post = await PostMessage.findById(id)
  if (!post) throw notFound()
  if (post.creator !== userId) {
    throw forbidden(`You can only ${action} your own stories`)
  }
  return post
}

function hasContent(message: string): boolean {
  return stripHtml(message).length > 0 || /<img/i.test(message)
}

/* -------------------------------------------------------------------------- */
/* queries                                                                    */
/* -------------------------------------------------------------------------- */

export async function listPosts(query: FeedQuery, userId?: string) {
  const { page, limit, q, tags, sort, range, feed, author } = query

  let authors: string[] | undefined
  if (author) {
    authors = [author]
  } else if (feed === 'following') {
    if (!userId) throw unauthorized('Sign in to see authors you follow')
    const me = await User.findById(userId).select('following')
    authors = me?.following ?? []
  }

  if (q && q !== 'none') await ensurePlainText()

  const match = buildFeedFilter({ q, tags, range, authors })
  const startIndex = (page - 1) * limit

  const [totalPosts, rows, allTags] = await Promise.all([
    PostMessage.countDocuments(match),
    PostMessage.aggregate(
      [
        { $match: match },
        {
          $addFields: {
            likesCount: { $size: { $ifNull: ['$likes', []] } },
            commentsCount: { $size: { $ifNull: ['$comments', []] } },
          },
        },
        {
          $addFields: {
            score: {
              $add: [
                { $ifNull: ['$views', 0] },
                { $multiply: ['$likesCount', 3] },
                { $multiply: ['$commentsCount', 2] },
              ],
            },
          },
        },
        { $sort: { ...sortStage(sort), _id: -1 } },
        { $skip: startIndex },
        { $limit: limit },
        {
          $project: { plainText: 0, likesCount: 0, commentsCount: 0, score: 0, __v: 0 },
        },
      ],
      { allowDiskUse: true }
    ),
    allVisibleTags(),
  ])

  const results: Record<string, unknown> = {
    totalPosts,
    allTags,
    results: await withAuthorAvatars(rows as PlainPost[]),
  }
  if (page * limit < totalPosts) results.next = { page: page + 1, limit }
  if (startIndex > 0) results.previous = { page: page - 1, limit }
  return results
}

export async function getTrending(limit: number) {
  const pipeline = (since?: Date) => [
    { $match: buildFeedFilter({ range: since }) },
    {
      $addFields: {
        score: {
          $add: [
            { $ifNull: ['$views', 0] },
            { $multiply: [{ $size: { $ifNull: ['$likes', []] } }, 3] },
            { $multiply: [{ $size: { $ifNull: ['$comments', []] } }, 2] },
          ],
        },
      },
    },
    { $sort: { score: -1 as const, createdAt: -1 as const } },
    { $limit: limit },
    { $project: { plainText: 0, message: 0, comments: 0, __v: 0 } },
  ]

  const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  let rows = await PostMessage.aggregate(pipeline(monthAgo))
  if (rows.length < Math.min(3, limit)) {
    rows = await PostMessage.aggregate(pipeline(undefined))
  }
  return { results: rows }
}

export async function listTags(withTag?: string) {
  const match = buildFeedFilter({ tags: withTag ? [withTag] : undefined })
  const rows = await PostMessage.aggregate<{ _id: string; name: string; count: number }>([
    { $match: match },
    { $unwind: '$tags' },
    { $group: { _id: { $toLower: '$tags' }, name: { $first: '$tags' }, count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
    { $limit: 80 },
  ])

  const exclude = withTag?.toLowerCase()
  return {
    tags: rows.filter((r) => r._id !== exclude).map((r) => ({ tag: r.name, count: r.count })),
  }
}

export async function suggest(rawQuery: string) {
  const q = rawQuery.trim()
  if (q.length < 2) return { titles: [], tags: [] as string[] }

  const rx = new RegExp(escapeRegex(q), 'i')
  const [titles, tagPool] = await Promise.all([
    PostMessage.find({ $and: [visibleFilter(), { title: rx }] })
      .select('title')
      .sort({ createdAt: -1 })
      .limit(5),
    PostMessage.distinct('tags', { $and: [visibleFilter(), { tags: rx }] }),
  ])

  const seen = new Set<string>()
  const tags: string[] = []
  for (const t of tagPool) {
    if (typeof t !== 'string' || !rx.test(t) || seen.has(t.toLowerCase())) continue
    seen.add(t.toLowerCase())
    tags.push(t)
    if (tags.length >= 5) break
  }

  return {
    titles: titles.map((t) => ({ _id: String(t._id), title: t.title || '' })),
    tags,
  }
}

/** The signed-in writer's own stories, including drafts, with totals. */
export async function listMyPosts(userId: string) {
  const docs = await PostMessage.find({ creator: userId })
    .sort({ updatedAt: -1, createdAt: -1 })
    .limit(300)

  const now = new Date()
  const results = docs.map((d) => serialize(d, now))

  const stats = results.reduce(
    (acc, p) => {
      acc.total += 1
      acc[p.status as 'draft' | 'published' | 'scheduled'] += 1
      if (p.status === 'published') {
        acc.views += p.views ?? 0
        acc.likes += p.likes?.length ?? 0
        acc.comments += p.comments?.length ?? 0
      }
      return acc
    },
    { total: 0, published: 0, draft: 0, scheduled: 0, views: 0, likes: 0, comments: 0 }
  )

  return { results, stats }
}

export async function getPost(id: string, userId?: string) {
  const post = await loadAccessiblePost(id, userId)
  return withAuthorAvatar(post)
}

export async function getRelated(id: string, userId?: string) {
  const post = await loadAccessiblePost(id, userId)

  const limit = 3
  const lowerTags = (post.tags || []).map((t) => t.toLowerCase())
  const excludeId = post._id

  let rows: PlainPost[] = []
  if (lowerTags.length > 0) {
    rows = await PostMessage.aggregate([
      { $match: { $and: [visibleFilter(), { _id: { $ne: excludeId } }] } },
      {
        $addFields: {
          overlap: {
            $size: {
              $setIntersection: [
                { $map: { input: { $ifNull: ['$tags', []] }, as: 't', in: { $toLower: '$$t' } } },
                lowerTags,
              ],
            },
          },
        },
      },
      { $match: { overlap: { $gt: 0 } } },
      { $sort: { overlap: -1, createdAt: -1 } },
      { $limit: limit },
      { $project: { plainText: 0, comments: 0, overlap: 0, __v: 0 } },
    ])
  }

  if (rows.length < limit) {
    const have = [excludeId, ...rows.map((r) => r._id)]
    const filler = await PostMessage.find({
      $and: [visibleFilter(), { _id: { $nin: have } }],
    })
      .sort({ createdAt: -1 })
      .limit(limit - rows.length)
    rows = rows.concat(filler.map((d) => ({ ...serialize(d), comments: [] })))
  }

  return { results: await withAuthorAvatars(rows) }
}

export async function recordView(id: string, userId?: string) {
  const post = await loadAccessiblePost(id, userId)
  // Authors reading their own story should not inflate its numbers.
  if (userId && post.creator === userId) return { views: post.views ?? 0 }
  const updated = await PostMessage.findByIdAndUpdate(
    post._id,
    { $inc: { views: 1 } },
    { new: true, timestamps: false }
  ).select('views')
  return { views: updated?.views ?? 0 }
}

/* -------------------------------------------------------------------------- */
/* commands                                                                   */
/* -------------------------------------------------------------------------- */

export async function createPost(userId: string, body: Record<string, unknown>) {
  const user = await User.findById(userId).select('name emailVerified')
  if (!user) throw unauthorized('Account no longer exists')

  const status = parseStatus(body.status) ?? 'published'
  const title =
    typeof body.title === 'string' ? body.title.trim().slice(0, MAX_TITLE_LENGTH) : ''
  const message = typeof body.message === 'string' ? body.message : ''

  if (status !== 'draft') {
    if (!title) throw badRequest('Please enter a blog title')
    if (!hasContent(message)) throw badRequest('Please add content to your blog story')
    if (isEmailConfigured() && user.emailVerified === false) {
      throw forbidden('Verify your email address before publishing')
    }
  }

  const state = resolvePublishState({ status, publishAt: parseDate(body.publishAt) })
  if ('error' in state) throw badRequest(state.error)

  const post = await PostMessage.create({
    title: title || 'Untitled draft',
    message,
    plainText: stripHtml(message),
    name: user.name,
    creator: String(user._id),
    tags: normalizeTags(body.tags),
    selectedFile: typeof body.selectedFile === 'string' ? body.selectedFile : '',
    status: state.status,
    publishAt: state.publishAt,
    createdAt: state.createdAt,
  })

  return serialize(post)
}

export async function updatePost(userId: string, id: string, body: Record<string, unknown>) {
  const post = await loadOwnedPost(id, userId, 'edit')
  const nextStatus = parseStatus(body.status)

  // A story a moderator took down stays down until a moderator restores it.
  if (post.moderation?.at && nextStatus && nextStatus !== 'draft') {
    throw forbidden(
      `This story was unpublished by a moderator${
        post.moderation.reason ? `: ${post.moderation.reason}` : ''
      }. It can be edited but not republished.`
    )
  }

  if (typeof body.title === 'string') {
    post.title = body.title.trim().slice(0, MAX_TITLE_LENGTH)
  }
  if (typeof body.message === 'string') {
    post.message = body.message
    post.plainText = stripHtml(body.message)
  }
  if (body.tags !== undefined) post.tags = normalizeTags(body.tags)
  if (typeof body.selectedFile === 'string') post.selectedFile = body.selectedFile

  const existing = {
    status: post.status,
    createdAt: post.createdAt ? new Date(post.createdAt) : undefined,
    publishAt: post.publishAt,
  }
  const state = resolvePublishState({
    status: nextStatus,
    publishAt: parseDate(body.publishAt),
    existing,
  })
  if ('error' in state) throw badRequest(state.error)

  if (state.status !== 'draft') {
    if (!post.title?.trim()) throw badRequest('Please enter a blog title')
    if (!hasContent(post.message || '')) {
      throw badRequest('Please add content to your blog story')
    }
    if (existing.status === 'draft' && isEmailConfigured()) {
      const user = await User.findById(userId).select('emailVerified')
      if (user?.emailVerified === false) {
        throw forbidden('Verify your email address before publishing')
      }
    }
  } else if (!post.title?.trim()) {
    post.title = 'Untitled draft'
  }

  post.status = state.status
  post.publishAt = state.publishAt
  post.createdAt = state.createdAt

  await post.save()
  return withAuthorAvatar(post)
}

export async function deletePost(userId: string, id: string) {
  const post = await loadOwnedPost(id, userId, 'delete')
  await post.deleteOne()
  // Remove dangling bookmarks so saved lists do not point at deleted stories.
  await User.updateMany({ bookmarks: String(post._id) }, { $pull: { bookmarks: String(post._id) } })
  return { message: 'Post Deleted Successfully!' }
}

export async function toggleLike(userId: string, id: string) {
  const post = await loadAccessiblePost(id, userId)
  const liked = post.likes.includes(userId)
  const updated = await PostMessage.findByIdAndUpdate(
    post._id,
    liked ? { $pull: { likes: userId } } : { $addToSet: { likes: userId } },
    { new: true, timestamps: false }
  )
  return withAuthorAvatar(updated)
}

export async function addComment(userId: string, id: string, body: Record<string, unknown>) {
  const post = await loadAccessiblePost(id, userId)

  const text = typeof body.comment === 'string' ? body.comment.trim() : ''
  if (!text) throw badRequest('Comment cannot be empty')
  if (text.length > MAX_COMMENT_LENGTH) {
    throw badRequest(`Comments are limited to ${MAX_COMMENT_LENGTH} characters`)
  }

  const user = await User.findById(userId).select('name')
  if (!user) throw unauthorized('Account no longer exists')

  let parentId: string | undefined
  if (typeof body.parentId === 'string' && body.parentId) {
    const parent = post.comments.find((c) => String(c._id) === body.parentId)
    if (!parent) throw notFound('Comment to reply to not found')
    // Threads are one level deep: replying to a reply attaches to its parent.
    parentId = parent.parentId || String(parent._id)
  }

  post.comments.push({
    creator: String(user._id),
    name: user.name,
    comment: text,
    parentId,
    createdAt: new Date(),
  })
  await post.save({ timestamps: false })

  return withAuthorAvatar(post)
}

export async function deleteComment(userId: string, id: string, commentId: string) {
  const post = await loadAccessiblePost(id, userId)

  const target = post.comments.find((c) => String(c._id) === commentId)
  if (!target) throw notFound('Comment not found')

  if (target.creator !== userId && post.creator !== userId) {
    throw forbidden('You cannot delete this comment')
  }

  const targetId = String(target._id)
  // Deleting a top-level comment also removes its replies.
  post.comments = post.comments.filter(
    (c) => String(c._id) !== targetId && c.parentId !== targetId
  ) as typeof post.comments
  await post.save({ timestamps: false })

  return withAuthorAvatar(post)
}
