import mongoose from 'mongoose'

export interface IUser {
  name: string
  email: string
  password: string
  id?: string
  bio?: string
  avatar?: string
  /** Saved post ids */
  bookmarks: string[]
  /** User ids this user follows */
  following: string[]
  /** Missing means a normal user. Only set by the create-admin script or a super admin. */
  role?: 'user' | 'admin' | 'superadmin'
  /** Custom role (models/role.ts) whose permissions this admin receives. */
  roleId?: string
  /** Extra permissions granted on top of the role (super admins implicitly have all). */
  permissions: string[]
  /** Suspended accounts cannot sign in. Missing means active. */
  status?: 'active' | 'suspended'
  /** Bumped to sign the user out everywhere: tokens carrying an older value stop working. */
  tokenVersion?: number
  /** false only for accounts created after email verification was introduced */
  emailVerified?: boolean
  /** false for social-login accounts that never chose a password */
  hasPassword?: boolean
  verifyTokenHash?: string
  verifyTokenExpires?: Date
  resetTokenHash?: string
  resetTokenExpires?: Date
  googleId?: string
  githubId?: string
}

const userSchema = new mongoose.Schema<IUser>({
  name: { type: String, required: true },
  email: { type: String, required: true },
  password: { type: String, required: true },
  id: { type: String },
  bio: { type: String, default: '' },
  avatar: { type: String, default: '' },
  bookmarks: { type: [String], default: [] },
  following: { type: [String], default: [] },
  role: { type: String, enum: ['user', 'admin', 'superadmin'] },
  roleId: { type: String, index: true },
  permissions: { type: [String], default: [] },
  status: { type: String, enum: ['active', 'suspended'] },
  tokenVersion: { type: Number, default: 0 },
  emailVerified: { type: Boolean },
  hasPassword: { type: Boolean },
  verifyTokenHash: { type: String, select: false },
  verifyTokenExpires: { type: Date, select: false },
  resetTokenHash: { type: String, select: false },
  resetTokenExpires: { type: Date, select: false },
  googleId: { type: String, index: true, sparse: true },
  githubId: { type: String, index: true, sparse: true },
})

const User = mongoose.model<IUser>('User', userSchema)

export default User
