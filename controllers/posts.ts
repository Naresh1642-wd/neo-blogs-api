import type { Request, Response } from 'express'
import mongoose from 'mongoose'
import PostMessage from '../models/postMessage.js'

interface PageEdge {
  page: number
  limit: number
}

interface PaginatedPostsResult {
  totalPosts?: number
  next?: PageEdge
  previous?: PageEdge
  results?: unknown[]
  allTags?: string[]
}

function getQueryString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unexpected error'
}

export const getPosts = async (req: Request, res: Response) => {
  const limitParam = getQueryString(req.query?.limit)
  const pageParam = getQueryString(req.query?.page)
  const limit = parseInt(limitParam || '', 10) || 6
  const page = parseInt(pageParam || '', 10) || 1

  const startIndex = (page - 1) * limit
  const endIndex = page * limit

  const results: PaginatedPostsResult = {}

  try {
    const totalDocuments = await PostMessage.countDocuments().exec()

    results.totalPosts = totalDocuments

    if (endIndex < totalDocuments) {
      results.next = {
        page: page + 1,
        limit,
      }
    }

    if (startIndex > 0) {
      results.previous = {
        page: page - 1,
        limit,
      }
    }

    results.results = await PostMessage.aggregate(
      [{ $sort: { createdAt: -1 } }, { $skip: startIndex }, { $limit: limit }],
      { allowDiskUse: true }
    )

    const allTagsRaw = await PostMessage.distinct('tags')
    results.allTags = allTagsRaw
      .map((t) => (typeof t === 'string' ? t.trim() : ''))
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b))

    return res.status(200).json(results)
  } catch (error) {
    return res.status(404).json({ message: getErrorMessage(error) })
  }
}

export const createPost = async (req: Request, res: Response) => {
  const post = req.body
  const newPost = new PostMessage(post)
  try {
    await newPost.save()
    return res.status(201).json(newPost)
  } catch (error) {
    return res.status(409).json({ message: getErrorMessage(error) })
  }
}

export const getPostsBySearch = async (req: Request, res: Response) => {
  const searchQuery = getQueryString(req.query?.searchQuery)
  const tags = getQueryString(req.query?.tags)

  const limitParam = getQueryString(req.query?.limit)
  const pageParam = getQueryString(req.query?.page)
  const limit = parseInt(limitParam || '', 10) || 6
  const page = parseInt(pageParam || '', 10) || 1

  const startIndex = (page - 1) * limit
  const endIndex = page * limit

  const results: PaginatedPostsResult = {}

  try {
    const conditions: Record<string, unknown>[] = []

    if (searchQuery && searchQuery !== 'none') {
      const escapedQuery = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      conditions.push({ title: new RegExp(escapedQuery, 'i') })
    }

    if (tags && tags !== 'none') {
      const tagRegexList = tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .map(
          (t) =>
            new RegExp(`^${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')
        )
      if (tagRegexList.length > 0) {
        conditions.push({ tags: { $in: tagRegexList } })
      }
    }

    const queryFilter = conditions.length > 0 ? { $or: conditions } : {}
    const posts = await PostMessage.find(queryFilter).sort({ createdAt: -1 })

    results.totalPosts = posts.length

    if (endIndex < posts.length) {
      results.next = {
        page: page + 1,
        limit,
      }
    }

    if (startIndex > 0) {
      results.previous = {
        page: page - 1,
        limit,
      }
    }

    results.results = posts.slice(startIndex, endIndex)

    const allTagsRaw = await PostMessage.distinct('tags')
    results.allTags = allTagsRaw
      .map((t) => (typeof t === 'string' ? t.trim() : ''))
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b))

    return res.json(results)
  } catch (error) {
    return res.status(404).json({ message: getErrorMessage(error) })
  }
}

export const getPost = async (req: Request<{ id: string }>, res: Response) => {
  const { id: _id } = req.params
  if (!mongoose.isValidObjectId(_id)) {
    return res.status(404).json({ message: 'No Post with id found!' })
  }
  try {
    const post = await PostMessage.findById(_id)
    return res.json(post)
  } catch (error) {
    return res.status(404).json({ message: getErrorMessage(error) })
  }
}

export const updatePost = async (req: Request<{ id: string }>, res: Response) => {
  const { id: _id } = req.params
  const updPost = req.body

  if (!mongoose.isValidObjectId(_id)) {
    return res.status(404).json({ message: 'No Post with id found!' })
  }

  const updatedPost = await PostMessage.findByIdAndUpdate(_id, updPost, {
    new: true,
  })

  return res.json(updatedPost)
}

export const deletePost = async (req: Request<{ id: string }>, res: Response) => {
  const { id: _id } = req.params

  if (!mongoose.isValidObjectId(_id)) {
    return res.status(404).json({ message: 'No Post with id found!' })
  }

  await PostMessage.findByIdAndDelete(_id)

  return res.json({ message: 'Post Deleted Successfully!' })
}
