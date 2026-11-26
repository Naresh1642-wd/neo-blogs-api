import mongoose from 'mongoose'

export interface IComment {
  _id?: mongoose.Types.ObjectId
  creator?: string
  comment?: string
  createdAt?: Date | string
}

export interface IPostMessage {
  title?: string
  message?: string
  name?: string
  creator?: string
  tags: string[]
  selectedFile?: string
  likes: string[]
  comments: IComment[]
  createdAt: Date | string
}

const postSchema = new mongoose.Schema<IPostMessage>({
  title: String,
  message: String,
  name: String,
  creator: String,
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
        comment: String,
        createdAt: {
          type: Date,
          default: () => new Date(),
        },
      },
    ],
    default: [],
  },
  createdAt: {
    type: Date,
    default: () => new Date(),
  },
})

const PostMessage = mongoose.model<IPostMessage>('PostMessage', postSchema)

export default PostMessage
