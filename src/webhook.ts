import { decodeBase64 } from './base64.js'
import { WebhookVerificationError } from './errors.js'
import type { WebhookEvent } from './types.js'

/** How far a delivery's `webhook-timestamp` may be from now before it is refused as a replay. */
export const WEBHOOK_TOLERANCE_SECONDS = 5 * 60

/**
 * A delivery's request headers: a fetch `Headers`, or a plain record such as Node's
 * `IncomingHttpHeaders` (names matched case-insensitively).
 */
export type WebhookHeaders = Headers | Record<string, string | string[] | undefined>

const encoder = new TextEncoder()

/**
 * Verifies a webhook delivery signed with the Standard Webhooks scheme and returns its event.
 *
 * The signed content is `${webhook-id}.${webhook-timestamp}.${rawBody}`, signed with HMAC-SHA256
 * under the base64-decoded secret (after its `whsec_` prefix). `webhook-signature` holds one or
 * more space-separated `v1,<base64>` entries; any one that matches is enough. A timestamp more than
 * five minutes from now is refused. Signatures are compared by WebCrypto's constant-time verify.
 *
 * @example
 *   const secret = env.ENTROPOST_WEBHOOK_SECRET
 *   const event = await verifyWebhook(await request.text(), request.headers, secret)
 *   if (event.type === 'email.bounced') markBounced(event.data.recipient)
 *
 * @param rawBody - The request body exactly as received; re-serialized JSON will not verify.
 * @param headers - The request headers.
 * @param secret - The endpoint's signing secret, `whsec_…`.
 * @throws {WebhookVerificationError} When the headers are missing, the timestamp is out of range,
 *   no signature matches, or the verified body is not an event.
 */
export async function verifyWebhook(
  rawBody: string | Uint8Array | ArrayBuffer,
  headers: WebhookHeaders,
  secret: string,
): Promise<WebhookEvent> {
  const id = header(headers, 'webhook-id')
  const timestamp = header(headers, 'webhook-timestamp')
  const signature = header(headers, 'webhook-signature')
  if (!id || !timestamp || !signature) {
    throw new WebhookVerificationError('missing webhook signature headers')
  }
  if (!/^[+-]?\d+$/.test(timestamp)) {
    throw new WebhookVerificationError('invalid webhook timestamp')
  }
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > WEBHOOK_TOLERANCE_SECONDS) {
    throw new WebhookVerificationError('webhook timestamp is outside the accepted tolerance')
  }
  const keyBytes = decodeBase64(secret.trim().replace(/^whsec_/, ''))
  if (keyBytes === undefined) {
    throw new WebhookVerificationError('the webhook secret is not a whsec_ base64 secret')
  }

  const body = typeof rawBody === 'string' ? encoder.encode(rawBody) : new Uint8Array(rawBody)
  const prefix = encoder.encode(`${id}.${timestamp}.`)
  const signed = new Uint8Array(prefix.length + body.length)
  signed.set(prefix)
  signed.set(body, prefix.length)

  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  )
  let verified = false
  for (const entry of signature.split(/\s+/)) {
    const [version, value] = entry.split(',', 2)
    const candidate = version === 'v1' && value !== undefined ? decodeBase64(value) : undefined
    // oxlint-disable-next-line no-await-in-loop -- stops at the first matching entry; a header carries one or two
    if (candidate !== undefined && (await crypto.subtle.verify('HMAC', key, candidate, signed))) {
      verified = true
      break
    }
  }
  if (!verified) throw new WebhookVerificationError('webhook signature verification failed')

  const text = typeof rawBody === 'string' ? rawBody : new TextDecoder().decode(body)
  let event: unknown
  try {
    event = JSON.parse(text)
  } catch (err) {
    throw new WebhookVerificationError('the webhook body is not JSON', { cause: err })
  }
  if (!isEvent(event)) throw new WebhookVerificationError('the webhook body is not an event')
  return event
}

/**
 * Checks the envelope of a signed body. The signature already proves Entropost sent it, so the
 * fields inside `data` are taken as the documented shape.
 */
function isEvent(value: unknown): value is WebhookEvent {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof value.type === 'string' &&
    'data' in value &&
    typeof value.data === 'object' &&
    value.data !== null
  )
}

function header(headers: WebhookHeaders, name: string): string | undefined {
  if (headers instanceof Headers) return headers.get(name)?.trim() ?? undefined
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name) continue
    return (Array.isArray(value) ? value[0] : value)?.trim()
  }
  return undefined
}
