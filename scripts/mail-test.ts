/**
 * Checks your email setup and sends one test message.
 *
 *   npm run mail:test -- you@example.com
 *
 * Reads the same environment variables as the server (see .env.example).
 */
import dotenv from 'dotenv'

dotenv.config()

import { sendMail, verifyMailer } from '../utils/mailer.js'

async function main() {
  const to = process.argv[2]
  if (!to) throw new Error('Usage: npm run mail:test -- you@example.com')

  const check = await verifyMailer()
  console.log(`Provider: ${check.mode}`)
  if (!check.ok) {
    console.error(`Email is NOT working: ${check.detail}`)
    if (check.mode === 'gmail') {
      console.error('Gmail needs 2-step verification on and an App Password (not your normal password).')
    }
    process.exit(1)
  }

  const sent = await sendMail({
    to,
    subject: 'Neo Blogs test email',
    heading: 'Email is working',
    body: 'If you can read this, Neo Blogs can send verification and password-reset emails.',
    buttonLabel: 'Open Neo Blogs',
    link: process.env.CLIENT_URL?.split(',')[0]?.trim() || 'http://localhost:3000',
  })
  console.log(sent ? `Sent to ${to}. Check the inbox (and spam).` : 'Message created (preview mode: see the URL above).')
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
