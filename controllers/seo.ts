import type { Request, Response } from 'express'
import { findShareablePost, listSitemapEntries } from '../services/seoService.js'
import { asyncHandler } from '../utils/http.js'
import { clientUrl } from '../utils/mailer.js'
import { stripHtml } from '../utils/postRules.js'

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`
}

/**
 * Social crawlers (WhatsApp, X, LinkedIn, Slack) do not run JavaScript, so a
 * single-page app cannot give them a title or image. Sharing this URL instead
 * serves the Open Graph tags, then sends real visitors on to the story.
 */
export const sharePage = asyncHandler(async (req: Request<{ id: string }>, res: Response) => {
  const base = clientUrl()
  const { id } = req.params
  const post = await findShareablePost(id)
  if (!post) return res.redirect(302, `${base}/posts`)

  const target = `${base}/post/${id}`
  const title = truncate(post.title || 'Neo Blogs story', 90)
  const description = truncate(
    stripHtml(post.message || '') || 'Read this story on Neo Blogs.',
    200
  )
  const image = post.selectedFile || ''

  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Cache-Control', 'public, max-age=300')
  return res.send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(title)} | Neo Blogs</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(target)}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Neo Blogs">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(target)}">
${image ? `<meta property="og:image" content="${esc(image)}">` : ''}
${post.name ? `<meta property="article:author" content="${esc(post.name)}">` : ''}
<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
${image ? `<meta name="twitter:image" content="${esc(image)}">` : ''}
<meta http-equiv="refresh" content="0; url=${esc(target)}">
</head>
<body>
<p>Redirecting to <a href="${esc(target)}">${esc(title)}</a>…</p>
<script>location.replace(${JSON.stringify(target)})</script>
</body>
</html>`)
})

export const sitemap = asyncHandler(async (_req: Request, res: Response) => {
  const base = clientUrl()
  const { posts, tags } = await listSitemapEntries()

  const urls: { loc: string; lastmod?: string }[] = [
    { loc: `${base}/` },
    { loc: `${base}/posts` },
    ...posts.map((p) => ({
      loc: `${base}/post/${p.id}`,
      lastmod: p.lastModified.toISOString(),
    })),
    ...tags.map((t) => ({ loc: `${base}/tag/${encodeURIComponent(t)}` })),
  ]

  res.setHeader('Content-Type', 'application/xml; charset=utf-8')
  res.setHeader('Cache-Control', 'public, max-age=3600')
  return res.send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
      .map(
        (u) =>
          `  <url><loc>${esc(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`
      )
      .join('\n')}\n</urlset>`
  )
})
