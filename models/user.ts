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
