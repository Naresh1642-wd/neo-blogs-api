import mongoose from 'mongoose'

export interface IUser {
  name: string
  email: string
  password: string
  id?: string
}

const userSchema = new mongoose.Schema<IUser>({
  name: { type: String, required: true },
  email: { type: String, required: true },
  password: { type: String, required: true },
  id: { type: String },
})

const User = mongoose.model<IUser>('User', userSchema)

export default User
