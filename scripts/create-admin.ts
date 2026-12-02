/**
 * Creates or updates an admin / super admin account.
 *
 *   npx tsx scripts/create-admin.ts <username> <password> <admin|superadmin> [displayName]
 *
 * The username is stored in the account's email field and is what you type on the
 * admin login page. The password is hashed before saving and never written to a file.
 * Running it again for the same username resets that account's password and role.
 */
import bcrypt from 'bcryptjs'
import dotenv from 'dotenv'
import mongoose from 'mongoose'

dotenv.config()

import User from '../models/user.js'
import { escapeRegex } from '../utils/postRules.js'

async function main() {
  const [usernameArg, password, role, displayName] = process.argv.slice(2)
  if (!usernameArg || !password || (role !== 'admin' && role !== 'superadmin')) {
    throw new Error('Usage: npx tsx scripts/create-admin.ts <username> <password> <admin|superadmin> [displayName]')
  }
  if (!process.env.CONNECTION_URL) throw new Error('CONNECTION_URL is not set')
  if (password.length < 6) throw new Error('Password must be at least 6 characters')

  const username = usernameArg.trim().toLowerCase()
  const hash = await bcrypt.hash(password, 12)

  await mongoose.connect(process.env.CONNECTION_URL)
  try {
    const existing = await User.findOne({ email: new RegExp(`^${escapeRegex(username)}$`, 'i') })
    if (existing) {
      existing.password = hash
      existing.role = role
      existing.status = 'active'
      existing.emailVerified = true
      existing.hasPassword = true
      if (displayName) existing.name = displayName
      await existing.save()
      console.log(`Updated existing account "${username}" -> ${role} (password reset)`)
    } else {
      await User.create({
        name: displayName || (role === 'superadmin' ? 'Super Admin' : 'Admin'),
        email: username,
        password: hash,
        role,
        status: 'active',
        emailVerified: true,
        hasPassword: true,
      })
      console.log(`Created ${role} account "${username}"`)
    }
    if (password.length < 10) {
      console.warn('Warning: this password is short. Choose a longer one before going live.')
    }
  } finally {
    await mongoose.disconnect()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
