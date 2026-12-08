// Thrown by route handlers to answer with a specific status; anything else becomes a 500.
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
