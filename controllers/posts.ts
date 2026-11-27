/**
 * HTTP layer for posts: read the request, call the service, send the response.
 * No database access or business rules here; see services/postService.ts.
 */
import type { Request, Response } from 'express'

import * as posts from '../services/postService.js'
import { asyncHandler, queryInt, queryString } from '../utils/http.js'
import { parseSort, parseTagList, rangeStart } from '../utils/postRules.js'

type IdParams = { id: string }
const body = (req: Request) => (req.body ?? {}) as Record<string, unknown>

export const getPosts = asyncHandler(async (req: Request, res: Response) => {
  const result = await posts.listPosts(
    {
      limit: queryInt(req.query?.limit, 6, 50),
      page: queryInt(req.query?.page, 1, 100000),
      q: queryString(req.query?.q) ?? queryString(req.query?.searchQuery),
      tags: parseTagList(req.query?.tags),
      sort: parseSort(req.query?.sort),
      range: rangeStart(req.query?.range),
      feed: queryString(req.query?.feed),
      author: queryString(req.query?.author),
    },
    req.userId
  )
  res.status(200).json(result)
})

/** Kept so older clients calling /posts/search keep working. */
export const getPostsBySearch = getPosts

export const getTrending = asyncHandler(async (req: Request, res: Response) => {
  res.json(await posts.getTrending(queryInt(req.query?.limit, 5, 20)))
})

export const getTags = asyncHandler(async (req: Request, res: Response) => {
  res.json(await posts.listTags(parseTagList(req.query?.with)[0]))
})

export const getSuggestions = asyncHandler(async (req: Request, res: Response) => {
  res.json(await posts.suggest(queryString(req.query?.q) ?? ''))
})

export const getMyPosts = asyncHandler(async (req: Request, res: Response) => {
  res.json(await posts.listMyPosts(req.userId as string))
})

export const getPost = asyncHandler<IdParams>(async (req, res) => {
  res.json(await posts.getPost(req.params.id, req.userId))
})

export const getRelated = asyncHandler<IdParams>(async (req, res) => {
  res.json(await posts.getRelated(req.params.id, req.userId))
})

export const recordView = asyncHandler<IdParams>(async (req, res) => {
  res.json(await posts.recordView(req.params.id, req.userId))
})

export const createPost = asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json(await posts.createPost(req.userId as string, body(req)))
})

export const updatePost = asyncHandler<IdParams>(async (req, res) => {
  res.json(await posts.updatePost(req.userId as string, req.params.id, body(req)))
})

export const deletePost = asyncHandler<IdParams>(async (req, res) => {
  res.json(await posts.deletePost(req.userId as string, req.params.id))
})

export const toggleLike = asyncHandler<IdParams>(async (req, res) => {
  res.json(await posts.toggleLike(req.userId as string, req.params.id))
})

export const addComment = asyncHandler<IdParams>(async (req, res) => {
  res.status(201).json(await posts.addComment(req.userId as string, req.params.id, body(req)))
})

export const deleteComment = asyncHandler<IdParams & { commentId: string }>(async (req, res) => {
  res.json(
    await posts.deleteComment(req.userId as string, req.params.id, req.params.commentId)
  )
})
