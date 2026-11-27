import mongoose from 'mongoose'
import type { PostStatus } from '../utils/postRules.js'

export interface IComment {
  _id?: mongoose.Types.ObjectId
  creator?: string
  /** Display name. Legacy comments instead embed it as "Name: text". */
  name?: string
  comment?: string
  /** Set on replies; points at the top-level comment's _id */
  parentId?: string
  createdAt?: Date | string
}

export interface IPostMessage {
  title?: string
  message?: string
  /** Search-friendly copy of `message` without markup. Never sent to clients. */
  plainText?: string
  name?: string
  creator?: string
  tags: string[]
  selectedFile?: string
  likes: string[]
  comments: IComment[]
  views: number
  /** Missing on legacy posts, which are treated as published. */
  status?: PostStatus
  publishAt?: Date
  createdAt: Date | string
  updatedAt?: Date | string
}

const postSchema = new mongoose.Schema<IPostMessage>(
  {
    title: String,
    message: String,
    plainText: { type: String, select: false },
    name: String,
    creator: { type: String, index: true },
    tags: [String],
    selectedFile: String,
    likes: {
      type: [String],
      default: [],
    },
    comments: {
      type: [
        {
          creator: String,
          name: String,
          comment: String,
          parentId: String,
          createdAt: {
            type: Date,
            default: () => new Date(),
          },
        },
      ],
      default: [],
    },
    views: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ['draft', 'published', 'scheduled'],
      default: 'published',
    },
    publishAt: Date,
    createdAt: {
      type: Date,
      default: () => new Date(),
    },
  },
  { timestamps: { createdAt: false, updatedAt: true } }
)

postSchema.index({ createdAt: -1 })

const PostMessage = mongoose.model<IPostMessage>('PostMessage', postSchema)

export default PostMessage
