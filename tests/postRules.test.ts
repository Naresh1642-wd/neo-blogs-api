import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  buildFeedFilter,
  effectiveStatus,
  escapeRegex,
  isValidEmail,
  normalizeTags,
  parseSort,
  parseTagList,
  rangeStart,
  resolvePublishState,
  sortStage,
  stripHtml,
  visibleFilter,
} from '../utils/postRules.js'
import { createToken, hashToken } from '../utils/tokens.js'

const NOW = new Date('2026-06-01T12:00:00.000Z')
const HOUR = 60 * 60 * 1000

describe('stripHtml', () => {
  it('removes tags, scripts and entities', () => {
    assert.equal(
      stripHtml('<h1>Hi</h1><script>alert(1)</script><p>a&nbsp;&amp;&nbsp;b</p>'),
      'Hi a & b'
    )
  })

  it('does not index image markup', () => {
    assert.equal(stripHtml('<img src="https://x.test/a.png">'), '')
  })
})

describe('normalizeTags', () => {
  it('trims, dedupes case-insensitively and limits count/length', () => {
    assert.deepEqual(normalizeTags([' AI ', 'ai', 'Design', '', 42, 'a,b']), [
      'AI',
      'Design',
      'ab',
    ])
    assert.equal(normalizeTags(Array.from({ length: 30 }, (_, i) => `t${i}`)).length, 10)
    assert.equal(normalizeTags(['x'.repeat(100)])[0].length, 30)
  })

  it('ignores non-arrays', () => {
    assert.deepEqual(normalizeTags('nope'), [])
  })
})

describe('resolvePublishState', () => {
  it('publishes immediately by default', () => {
    const r = resolvePublishState({ now: NOW })
    assert.deepEqual(r, { status: 'published', createdAt: NOW })
  })

  it('rejects scheduling without a date or in the past', () => {
    assert.ok('error' in resolvePublishState({ status: 'scheduled', now: NOW }))
    assert.ok(
      'error' in
        resolvePublishState({
          status: 'scheduled',
          publishAt: new Date(NOW.getTime() - HOUR),
          now: NOW,
        })
    )
  })

  it('uses publishAt as the publish date for scheduled posts', () => {
    const at = new Date(NOW.getTime() + HOUR)
    const r = resolvePublishState({ status: 'scheduled', publishAt: at, now: NOW })
    assert.deepEqual(r, { status: 'scheduled', publishAt: at, createdAt: at })
  })

  it('keeps an unchanged schedule even if it is about to elapse', () => {
    const at = new Date(NOW.getTime() - 1000)
    const r = resolvePublishState({
      status: 'scheduled',
      publishAt: at,
      now: NOW,
      existing: { status: 'scheduled', publishAt: at, createdAt: at },
    })
    assert.ok(!('error' in r))
  })

  it('stamps "now" when a draft goes live, but keeps the date when editing a live post', () => {
    const created = new Date('2026-01-01T00:00:00.000Z')
    const live = resolvePublishState({
      status: 'published',
      now: NOW,
      existing: { status: 'draft', createdAt: created },
    })
    assert.ok(!('error' in live) && live.createdAt.getTime() === NOW.getTime())

    const edited = resolvePublishState({
      status: 'published',
      now: NOW,
      existing: { status: 'published', createdAt: created },
    })
    assert.ok(!('error' in edited) && edited.createdAt.getTime() === created.getTime())
  })

  it('treats legacy posts without a status as live', () => {
    const created = new Date('2025-01-01T00:00:00.000Z')
    const r = resolvePublishState({ now: NOW, existing: { createdAt: created } })
    assert.ok(!('error' in r) && r.status === 'published' && r.createdAt.getTime() === created.getTime())
  })
})

describe('effectiveStatus', () => {
  it('turns elapsed schedules into published', () => {
    assert.equal(
      effectiveStatus({ status: 'scheduled', publishAt: new Date(NOW.getTime() - 1) }, NOW),
      'published'
    )
    assert.equal(
      effectiveStatus({ status: 'scheduled', publishAt: new Date(NOW.getTime() + HOUR) }, NOW),
      'scheduled'
    )
    assert.equal(effectiveStatus({}, NOW), 'published')
    assert.equal(effectiveStatus({ status: 'draft' }, NOW), 'draft')
  })
})

describe('feed filters', () => {
  it('visibleFilter hides drafts and future schedules', () => {
    assert.deepEqual(visibleFilter(NOW), {
      $or: [
        { status: { $exists: false } },
        { status: 'published' },
        { status: 'scheduled', publishAt: { $lte: NOW } },
      ],
    })
  })

  it('buildFeedFilter always includes visibility and ANDs the rest', () => {
    const f = buildFeedFilter({
      q: 'react',
      tags: ['AI'],
      range: rangeStart('week', NOW),
      authors: ['u1'],
      now: NOW,
    }) as { $and: Record<string, unknown>[] }
    assert.equal(f.$and.length, 5)
    assert.deepEqual(f.$and[0], visibleFilter(NOW))
    assert.deepEqual(f.$and[4], { creator: { $in: ['u1'] } })
  })

  it('escapes regex input so searches cannot inject patterns', () => {
    assert.equal(escapeRegex('a.b*c'), 'a\\.b\\*c')
    const f = buildFeedFilter({ q: '(.*)', now: NOW }) as { $and: any[] }
    const rx = f.$and[1].$or[0].title as RegExp
    assert.ok(rx.test('x (.*) y'))
    assert.ok(!rx.test('anything'))
  })

  it('ignores the legacy "none" placeholder', () => {
    assert.deepEqual(parseTagList('none'), [])
    const f = buildFeedFilter({ q: 'none', now: NOW }) as { $and: unknown[] }
    assert.equal(f.$and.length, 1)
  })

  it('parses sort and ranges safely', () => {
    assert.equal(parseSort('popular'), 'popular')
    assert.equal(parseSort('DROP TABLE'), 'latest')
    assert.deepEqual(sortStage('latest'), { createdAt: -1 })
    assert.equal(rangeStart('bogus', NOW), undefined)
    assert.equal(rangeStart('day', NOW)?.getTime(), NOW.getTime() - 24 * HOUR)
  })
})

describe('misc', () => {
  it('validates emails', () => {
    assert.ok(isValidEmail('a@b.co'))
    assert.ok(!isValidEmail('nope'))
    assert.ok(!isValidEmail('a b@c.d'))
  })

  it('creates unguessable tokens and stores only the hash', () => {
    const a = createToken()
    const b = createToken()
    assert.notEqual(a.token, b.token)
    assert.equal(a.token.length, 64)
    assert.equal(hashToken(a.token), a.hash)
    assert.notEqual(a.token, a.hash)
  })
})
