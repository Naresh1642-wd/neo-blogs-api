/**
 * Pure helpers for post rules. No database or framework imports so they can be
 * unit tested in isolation.
 */

export type PostStatus = 'draft' | 'published' | 'scheduled'

export const MAX_TAGS = 10
export const MAX_TAG_LENGTH = 30
export const MAX_TITLE_LENGTH = 200
export const MAX_COMMENT_LENGTH = 500

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function stripHtml(html = ''): string {
  if (!html) return ''
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

/** Trim, drop empties and case-insensitive duplicates, enforce limits. */
export function normalizeTags(input: unknown): string[] {
  if (!Array.isArray(input)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of input) {
    if (typeof raw !== 'string') continue
    const tag = raw.replace(/,/g, '').trim().slice(0, MAX_TAG_LENGTH)
    if (!tag) continue
    const key = tag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
    if (out.length >= MAX_TAGS) break
  }
  return out
}

export function parseStatus(value: unknown): PostStatus | undefined {
  return value === 'draft' || value === 'published' || value === 'scheduled'
    ? value
    : undefined
}

export function parseDate(value: unknown): Date | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? undefined : d
}

export interface PublishInput {
  status?: PostStatus
  publishAt?: Date
  now?: Date
  /** Existing post state when updating. */
  existing?: { status?: PostStatus; createdAt?: Date; publishAt?: Date }
}

export interface PublishResult {
  status: PostStatus
  publishAt?: Date
  createdAt: Date
}

/**
 * Decides the final status and "published" timestamp.
 * `createdAt` doubles as the publish date so feeds sort correctly: a scheduled
 * post takes its publishAt, a draft that goes live takes "now".
 */
export function resolvePublishState(
  input: PublishInput
): PublishResult | { error: string } {
  const now = input.now ?? new Date()
  const existing = input.existing
  const status = input.status ?? existing?.status ?? 'published'

  if (status === 'scheduled') {
    const publishAt = input.publishAt ?? existing?.publishAt
    if (!publishAt) return { error: 'Choose a date and time to schedule this story' }
    const sameAsExisting =
      existing?.status === 'scheduled' &&
      existing.publishAt &&
      existing.publishAt.getTime() === publishAt.getTime()
    // Allow keeping an unchanged schedule, otherwise it must be in the future.
    if (!sameAsExisting && publishAt.getTime() <= now.getTime()) {
      return { error: 'Scheduled time must be in the future' }
    }
    return { status, publishAt, createdAt: publishAt }
  }

  if (status === 'draft') {
    return { status, createdAt: existing?.createdAt ?? now }
  }

  // published
  const wasLive = existing && existing.status !== 'draft'
  const wasScheduled = existing?.status === 'scheduled'
  if (existing && wasLive && !wasScheduled) {
    return { status, createdAt: existing.createdAt ?? now }
  }
  if (wasScheduled && existing?.publishAt && existing.publishAt <= now) {
    // The schedule already elapsed, so it has effectively been live.
    return { status, createdAt: existing.publishAt }
  }
  return { status, createdAt: now }
}

/** A scheduled post whose time has passed is live. */
export function effectiveStatus(
  post: { status?: PostStatus; publishAt?: Date | string },
  now = new Date()
): PostStatus {
  const status = post.status ?? 'published'
  if (status === 'scheduled' && post.publishAt) {
    return new Date(post.publishAt).getTime() <= now.getTime()
      ? 'published'
      : 'scheduled'
  }
  return status
}

/** Mongo filter matching only posts visible to the public right now. */
export function visibleFilter(now = new Date()): Record<string, unknown> {
  return {
    $or: [
      { status: { $exists: false } },
      { status: 'published' },
      { status: 'scheduled', publishAt: { $lte: now } },
    ],
  }
}

export type FeedSort = 'latest' | 'oldest' | 'popular' | 'discussed' | 'trending'
export type FeedRange = 'day' | 'week' | 'month' | 'year'

export function parseSort(value: unknown): FeedSort {
  return value === 'oldest' ||
    value === 'popular' ||
    value === 'discussed' ||
    value === 'trending'
    ? value
    : 'latest'
}

const RANGE_MS: Record<FeedRange, number> = {
  day: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
  month: 30 * 24 * 60 * 60 * 1000,
  year: 365 * 24 * 60 * 60 * 1000,
}

export function rangeStart(value: unknown, now = new Date()): Date | undefined {
  if (typeof value !== 'string' || !(value in RANGE_MS)) return undefined
  return new Date(now.getTime() - RANGE_MS[value as FeedRange])
}

export function parseTagList(value: unknown): string[] {
  if (typeof value !== 'string' || value === 'none') return []
  return normalizeTags(value.split(','))
}

export interface FeedFilterInput {
  q?: string
  tags?: string[]
  range?: Date
  authors?: string[]
  now?: Date
}

/**
 * Builds the `$and` filter for the public feed. Text search matches title,
 * plain-text body or tags; tag filters narrow further.
 */
export function buildFeedFilter(input: FeedFilterInput): Record<string, unknown> {
  const clauses: Record<string, unknown>[] = [visibleFilter(input.now)]

  const q = input.q?.trim()
  if (q && q !== 'none') {
    const rx = new RegExp(escapeRegex(q), 'i')
    clauses.push({
      $or: [{ title: rx }, { plainText: rx }, { tags: rx }],
    })
  }

  if (input.tags && input.tags.length > 0) {
    clauses.push({
      tags: {
        $in: input.tags.map((t) => new RegExp(`^${escapeRegex(t)}$`, 'i')),
      },
    })
  }

  if (input.range) clauses.push({ createdAt: { $gte: input.range } })
  if (input.authors) clauses.push({ creator: { $in: input.authors } })

  return { $and: clauses }
}

export function sortStage(sort: FeedSort): Record<string, 1 | -1> {
  switch (sort) {
    case 'oldest':
      return { createdAt: 1 }
    case 'popular':
      return { likesCount: -1, createdAt: -1 }
    case 'discussed':
      return { commentsCount: -1, createdAt: -1 }
    case 'trending':
      return { score: -1, createdAt: -1 }
    default:
      return { createdAt: -1 }
  }
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254
}
