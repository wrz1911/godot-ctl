export class CtlError extends Error {
  constructor(code, message, hint = undefined, details = undefined) {
    super(message)
    this.name = 'CtlError'
    this.code = code
    this.hint = hint
    this.details = details
  }
}

export function errorPayload(err) {
  if (err instanceof CtlError) {
    return {
      ok: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.hint ? { hint: err.hint } : {}),
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    }
  }
  return {
    ok: false,
    error: {
      code: 'INTERNAL',
      message: String((err && err.message) || err),
    },
  }
}
