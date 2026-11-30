/**
 * The error codes the API answers with. The server may add codes, so `EntropostError.code` is typed
 * to accept any string as well.
 */
export type ErrorCode =
  | 'invalid_request'
  | 'invalid_json'
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'payload_too_large'
  | 'rate_limited'
  | 'internal_error'

/** Options of {@link EntropostError}. */
export interface EntropostErrorInit {
  status: number
  code: ErrorCode | (string & {})
  message: string
  retryAfter?: number
}

/**
 * An error answer from the API. `status` is the HTTP status, `code` the API's error code and
 * `retryAfter` the seconds the server asked to wait (on a 429, when it sent `Retry-After`).
 */
export class EntropostError extends Error {
  override readonly name = 'EntropostError'
  readonly status: number
  readonly code: ErrorCode | (string & {})
  readonly retryAfter?: number

  constructor(init: EntropostErrorInit) {
    super(init.message)
    this.status = init.status
    this.code = init.code
    this.retryAfter = init.retryAfter
  }
}

/**
 * A webhook delivery that failed verification: missing headers, a stale timestamp or a bad
 * signature.
 */
export class WebhookVerificationError extends Error {
  override readonly name = 'WebhookVerificationError'
}
