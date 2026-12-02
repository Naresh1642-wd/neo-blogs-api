import cors from 'cors'
import express from 'express'
import type { NextFunction, Request, Response } from 'express'
import mongoose from 'mongoose'
import dotenv from 'dotenv'
dotenv.config()

import postRoutes from './routes/posts.js'
import userRoutes from './routes/user.js'
import adminRoutes from './routes/admin.js'
import { sharePage, sitemap } from './controllers/seo.js'
import { HttpError } from './utils/errors.js'

const app = express()

// Needed so rate limiting sees the real client IP behind Vercel / proxies.
app.set('trust proxy', 1)

app.use(express.json({ limit: '30mb' }))
app.use(express.urlencoded({ limit: '30mb', extended: true }))

// CLIENT_URL may hold several comma-separated origins (e.g. production + preview).
const allowedOrigins = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://192.168.1.33:3000',
  ...(process.env.CLIENT_URL || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean),
]

app.use(
  cors({
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
  })
)

const PORT = process.env.PORT || 5000
const connectionUrl = process.env.CONNECTION_URL

if (!connectionUrl) {
  console.error('[api] CONNECTION_URL is not set')
  process.exitCode = 1
}

// One shared connection promise. On serverless hosts (Vercel) the app is imported per
// cold start and requests can arrive before it is ready, so every request waits for it.
const dbReady = connectionUrl ? mongoose.connect(connectionUrl) : Promise.reject(new Error('CONNECTION_URL is not set'))
dbReady.catch((error) => console.error('[api] database connection failed:', error instanceof Error ? error.message : error))

app.use(async (_req: Request, res: Response, next: NextFunction) => {
  try {
    await dbReady
    next()
  } catch {
    res.status(503).json({ message: 'Service temporarily unavailable' })
  }
})

app.use('/posts', postRoutes)
app.use('/user', userRoutes)
app.use('/admin', adminRoutes)

// Public SEO endpoints: link-preview pages and the sitemap
app.get('/share/:id', sharePage)
app.get('/sitemap.xml', sitemap)

app.get('/health', (_req, res) => {
  res.json({ ok: true })
})

// Central error handler. Services throw HttpError for expected failures (bad input,
// not found, forbidden); anything else is logged and returned as a generic 500.
app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof HttpError) {
    return res.status(error.status).json({ message: error.message })
  }
  console.error('[api] unhandled error', error)
  return res.status(500).json({ message: 'Something Went Wrong!' })
})

// A long-running server (local dev, Render, Railway...) listens itself; Vercel supplies
// its own listener and calls the exported app per request.
if (!process.env.VERCEL) {
  dbReady.then(() => app.listen(PORT)).catch(() => undefined)
}

export default app
