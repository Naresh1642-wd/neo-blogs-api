import nodemailer, { type Transporter } from 'nodemailer'

/**
 * Three ways to send, in priority order:
 *  1. Generic SMTP  - SMTP_HOST / SMTP_USER / SMTP_PASS (Brevo, Resend, Mailjet, SES...)
 *  2. Gmail         - GMAIL_USER + GMAIL_APP_PASSWORD (free, no host or port needed)
 *  3. Dev preview   - MAIL_DEV_PREVIEW=true sends to a free Ethereal test inbox and logs
 *                     a preview URL. Nothing is delivered to a real mailbox.
 * With none of these the link is simply printed to the server console.
 */
let transporter: Transporter | null | undefined
let senderAddress = ''
let previewMode = false

const smtpConfigured = () =>
  Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS)
const gmailConfigured = () =>
  Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD)

/** True when emails reach real inboxes (preview mode does not count). */
export function isEmailConfigured(): boolean {
  return smtpConfigured() || gmailConfigured()
}

async function getTransporter(): Promise<Transporter | null> {
  if (transporter !== undefined) return transporter

  if (smtpConfigured()) {
    const port = Number(process.env.SMTP_PORT) || 587
    senderAddress = process.env.SMTP_USER as string
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE === 'true' || port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    })
  } else if (gmailConfigured()) {
    senderAddress = process.env.GMAIL_USER as string
    transporter = nodemailer.createTransport({
      service: 'gmail',
      // App Passwords are shown with spaces; Google accepts them without
      auth: { user: senderAddress, pass: (process.env.GMAIL_APP_PASSWORD as string).replace(/\s+/g, '') },
    })
  } else if (process.env.MAIL_DEV_PREVIEW === 'true') {
    try {
      const account = await nodemailer.createTestAccount()
      senderAddress = account.user
      previewMode = true
      transporter = nodemailer.createTransport({
        host: account.smtp.host,
        port: account.smtp.port,
        secure: account.smtp.secure,
        auth: { user: account.user, pass: account.pass },
      })
    } catch (error) {
      console.error('[mail] could not create a preview inbox', error instanceof Error ? error.message : error)
      transporter = null
    }
  } else {
    transporter = null
  }
  return transporter
}

/** Confirms the configured provider accepts our login. Used by scripts/mail-test.ts. */
export async function verifyMailer(): Promise<{ ok: boolean; mode: string; detail?: string }> {
  const t = await getTransporter()
  const mode = smtpConfigured() ? 'smtp' : gmailConfigured() ? 'gmail' : previewMode ? 'preview' : 'none'
  if (!t) return { ok: false, mode, detail: 'No email provider is configured' }
  try {
    await t.verify()
    return { ok: true, mode }
  } catch (error) {
    return { ok: false, mode, detail: error instanceof Error ? error.message : String(error) }
  }
}

export function clientUrl(): string {
  const first = (process.env.CLIENT_URL || 'http://localhost:3000')
    .split(',')[0]
    .trim()
  return first.replace(/\/+$/, '')
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

interface MailOptions {
  to: string
  subject: string
  heading: string
  body: string
  buttonLabel: string
  link: string
}

function renderHtml({ heading, body, buttonLabel, link }: MailOptions): string {
  const safeLink = escapeHtml(link)
  return `<!doctype html>
<html><body style="margin:0;background:#f8fafc;font-family:Segoe UI,Arial,sans-serif;color:#0f172a">
  <div style="max-width:520px;margin:32px auto;background:#ffffff;border-radius:16px;padding:32px;border:1px solid #e2e8f0">
    <p style="margin:0 0 16px;font-size:18px;font-weight:800;color:#4f46e5">Neo Blogs</p>
    <h1 style="margin:0 0 12px;font-size:22px">${escapeHtml(heading)}</h1>
    <p style="margin:0 0 24px;line-height:1.6;color:#475569">${escapeHtml(body)}</p>
    <a href="${safeLink}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:12px">${escapeHtml(buttonLabel)}</a>
    <p style="margin:24px 0 0;font-size:12px;color:#94a3b8;line-height:1.5">If the button does not work, copy this link into your browser:<br>${safeLink}</p>
  </div>
</body></html>`
}

/**
 * Sends a transactional email. When SMTP is not configured (local development)
 * the link is printed to the server console instead so flows stay testable.
 * Never throws: callers should not fail a request because email failed.
 */
export async function sendMail(options: MailOptions): Promise<boolean> {
  const t = await getTransporter()
  if (!t) {
    console.log(`[mail:dev] To: ${options.to} | ${options.subject}\n  ${options.link}`)
    return false
  }
  try {
    const info = await t.sendMail({
      from: process.env.MAIL_FROM || `Neo Blogs <${senderAddress}>`,
      to: options.to,
      subject: options.subject,
      html: renderHtml(options),
      text: `${options.heading}\n\n${options.body}\n\n${options.link}`,
    })
    if (previewMode) {
      console.log(`[mail:preview] ${options.subject} -> ${nodemailer.getTestMessageUrl(info)}`)
      return false // not delivered to a real inbox
    }
    return true
  } catch (error) {
    console.error('[mail] failed to send', error instanceof Error ? error.message : error)
    return false
  }
}

export function sendVerificationEmail(to: string, name: string, token: string) {
  return sendMail({
    to,
    subject: 'Verify your Neo Blogs email',
    heading: `Welcome, ${name}!`,
    body: 'Confirm your email address to unlock publishing on Neo Blogs. This link is valid for 24 hours.',
    buttonLabel: 'Verify email',
    link: `${clientUrl()}/verify-email/${token}`,
  })
}

export function sendPasswordResetEmail(to: string, name: string, token: string) {
  return sendMail({
    to,
    subject: 'Reset your Neo Blogs password',
    heading: 'Reset your password',
    body: `Hi ${name}, we received a request to reset your password. This link is valid for 1 hour. If this was not you, you can safely ignore this email.`,
    buttonLabel: 'Choose a new password',
    link: `${clientUrl()}/reset-password/${token}`,
  })
}

/** Tells an author a moderator acted on their story. Links to their dashboard. */
export function sendModerationEmail(
  to: string,
  name: string,
  subject: string,
  heading: string,
  body: string
) {
  return sendMail({
    to,
    subject,
    heading,
    body: `Hi ${name}, ${body}`,
    buttonLabel: 'Open your dashboard',
    link: `${clientUrl()}/dashboard`,
  })
}
