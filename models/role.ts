import mongoose from 'mongoose'

export const ROLE_COLORS = ['indigo', 'violet', 'sky', 'cyan', 'emerald', 'amber', 'rose', 'slate'] as const
export type RoleColor = (typeof ROLE_COLORS)[number]

/** A named set of admin permissions the super admin can assign to staff accounts. */
export interface IRole {
  name: string
  /** Lower-cased name, used to keep names unique regardless of case. */
  key: string
  description?: string
  permissions: string[]
  color: RoleColor
  createdBy?: string
  createdAt?: Date
  updatedAt?: Date
}

const roleSchema = new mongoose.Schema<IRole>(
  {
    name: { type: String, required: true, trim: true },
    key: { type: String, required: true, unique: true },
    description: { type: String, default: '' },
    permissions: { type: [String], default: [] },
    color: { type: String, enum: ROLE_COLORS, default: 'indigo' },
    createdBy: String,
  },
  { timestamps: true, versionKey: false }
)

const Role = mongoose.model<IRole>('Role', roleSchema)

export default Role
