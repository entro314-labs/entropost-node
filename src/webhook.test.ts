/// <reference types="vitest/globals" />
import { encodeBase64 } from './base64.js'
import { WebhookVerificationError } from './errors.js'
import { verifyWebhook } from './webhook.js'

// A fixed delivery signed by the server's algorithm (server/internal/standardwebhooks Sign); the Go
// SDK's tests check the same vector.
const SECRET = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'
const ID = 'msg_0b5e2c6e-4f3a-4d6b-9a51-2f1f3b7c9d10'
const TIMESTAMP = 1_795_600_805
const BODY =
  '{"type":"email.bounced","created_at":"2026-11-25T10:00:05Z","data":{"email_id":"6f1c3a52-0000-4000-8000-000000000001","from":"receipts@example.com","to":["b@x.test"],"cc":[],"bcc":[],"subject":"Receipt","key_name":"billing","created_at":"2026-11-25T10:00:00Z","recipient":"b@x.test","dsn":"5.1.1","detail":"user unknown"}}'
const SIGNATURE = 'v1,JL+FWRJEAG3mvWuzY72MqT6At7M2JoPqwjyzvjefIeQ='

/** Signs like the server's standardwebhooks.Sign: HMAC-SHA256 over "{id}.{timestamp}.{payload}". */
async function sign(
  secret: string,
  id: string,
  timestamp: string,
  payload: string,
): Promise<string> {
  const keyBytes = Uint8Array.from(
    atob(secret.replace(/^whsec_/, '')),
    (char) => char.codePointAt(0) ?? 0,
  )
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${id}.${timestamp}.${payload}`),
  )
  return `v1,${encodeBase64(new Uint8Array(mac))}`
}

const headersFor = (signature: string, timestamp = String(TIMESTAMP)) => ({
  'webhook-id': ID,
  'webhook-timestamp': timestamp,
  'webhook-signature': signature,
})

describe(verifyWebhook, () => {
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(TIMESTAMP * 1000 + 30_000)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('accepts the fixed vector and returns the typed event', async () => {
    const event = await verifyWebhook(BODY, headersFor(SIGNATURE), SECRET)
    expect(event.type).toBe('email.bounced')
    expect(event.data).toMatchObject({
      recipient: 'b@x.test',
      dsn: '5.1.1',
      detail: 'user unknown',
      to: ['b@x.test'],
    })
  })

  it('agrees with the signing algorithm', async () => {
    await expect(sign(SECRET, ID, String(TIMESTAMP), BODY)).resolves.toBe(SIGNATURE)
  })

  it('takes a fetch Headers, byte bodies and mixed-case record names', async () => {
    const headers = new Headers(headersFor(SIGNATURE))
    const bytes = new TextEncoder().encode(BODY)
    await expect(verifyWebhook(bytes, headers, SECRET)).resolves.toMatchObject({
      type: 'email.bounced',
    })
    await expect(verifyWebhook(bytes.buffer, headers, SECRET)).resolves.toMatchObject({
      type: 'email.bounced',
    })
    await expect(
      verifyWebhook(
        BODY,
        {
          'Webhook-Id': ID,
          'Webhook-Timestamp': [String(TIMESTAMP)],
          'Webhook-Signature': SIGNATURE,
        },
        SECRET,
      ),
    ).resolves.toMatchObject({ type: 'email.bounced' })
  })

  it('accepts any matching entry of several, and ignores other versions', async () => {
    const header = `v1a,${SIGNATURE.slice(3)} v1,${btoa('not it')} v1,%%% ${SIGNATURE}`
    await expect(verifyWebhook(BODY, headersFor(header), SECRET)).resolves.toMatchObject({
      type: 'email.bounced',
    })
  })

  it('verifies a freshly signed delivery at the real clock', async () => {
    vi.restoreAllMocks()
    const now = String(Math.floor(Date.now() / 1000))
    const signature = await sign(SECRET, ID, now, BODY)
    await expect(verifyWebhook(BODY, headersFor(signature, now), SECRET)).resolves.toMatchObject({
      type: 'email.bounced',
    })
  })

  it.each([
    ['a tampered body', BODY.replace('5.1.1', '2.0.0'), headersFor(SIGNATURE)],
    ['a tampered id', BODY, { ...headersFor(SIGNATURE), 'webhook-id': 'msg_other' }],
    ['a tampered timestamp', BODY, headersFor(SIGNATURE, String(TIMESTAMP + 1))],
    ['a signature from another version', BODY, headersFor(`v2,${SIGNATURE.slice(3)}`)],
  ])('refuses %s', async (_name, body, headers) => {
    await expect(verifyWebhook(body, headers, SECRET)).rejects.toThrow(
      'webhook signature verification failed',
    )
  })

  it('refuses another secret', async () => {
    await expect(
      verifyWebhook(BODY, headersFor(SIGNATURE), `whsec_${btoa('another secret')}`),
    ).rejects.toThrow(WebhookVerificationError)
  })

  it.each([
    ['six minutes old', TIMESTAMP * 1000 + 6 * 60_000],
    ['six minutes ahead', TIMESTAMP * 1000 - 6 * 60_000],
  ])('refuses a delivery %s', async (_name, now) => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    await expect(verifyWebhook(BODY, headersFor(SIGNATURE), SECRET)).rejects.toThrow(
      'outside the accepted tolerance',
    )
  })

  it('refuses missing headers and a malformed timestamp', async () => {
    await expect(verifyWebhook(BODY, { 'webhook-id': ID }, SECRET)).rejects.toThrow(
      'missing webhook signature headers',
    )
    await expect(verifyWebhook(BODY, headersFor(SIGNATURE, '17956x'), SECRET)).rejects.toThrow(
      'invalid webhook timestamp',
    )
  })

  it('refuses a signed body that is not an event', async () => {
    const body = '{"test": 2432232314}'
    const signature = await sign(SECRET, ID, String(TIMESTAMP), body)
    await expect(verifyWebhook(body, headersFor(signature), SECRET)).rejects.toThrow('not an event')
  })
})
