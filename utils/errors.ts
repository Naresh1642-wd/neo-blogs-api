/**
 * An expected failure with an HTTP status. Services throw these; the error
 * middleware in index.ts turns them into `{ message }` JSON responses.
 * Anything else that is thrown becomes a generic 500.
 */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message)
    this.name = 'HttpError'
  }
}

export const badRequest = (message: string) => new HttpError(400, message)
export const unauthorized = (message: string) => new HttpError(401, message)
export const forbidden = (message: string) => new HttpError(403, message)
export const conflict = (message: string) => new HttpError(409, message)
export const notFound =(message = 'Story not found') => new HttpError(404, message)
