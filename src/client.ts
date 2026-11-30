import { encodeBase64 } from './base64.js'
import { EntropostError } from './errors.js'
import type {
  Address,
  AddressInput,
  Attachment,
  BatchResult,
  ListParams,
  ListResult,
  Send,
  SendOptions,
  SendParams,
  SendResult,
  SendSummary,
  Tag,
} from './types.js'

/** The API's address when `baseUrl` is not given. */
export const DEFAULT_BASE_URL = 'https://api.entropost.com'

/** Options of {@link Entropost}. */
export interface EntropostOptions {
  /** The API's address; defaults to {@link DEFAULT_BASE_URL}. */
  baseUrl?: string
  /** The fetch to call; defaults to the global `fetch`. */
  fetch?: typeof fetch
}

/**
 * A client of the Entropost transactional API.
 *
 * @example
 *   const entropost = new Entropost(process.env.ENTROPOST_API_KEY!)
 *   const sent = await entropost.emails.send({
 *     from: 'Example <receipts@example.com>',
 *     to: 'ada@example.org',
 *     subject: 'Your receipt',
 *     text: 'Thanks!',
 *   })
 */
export class Entropost {
  /** Sending and reading sends. */
  readonly emails: Emails

  /**
   * @param apiKey - A transactional API key (`eptx_…`) from the dashboard.
   * @param options - The API's address and the fetch to use.
   */
  constructor(apiKey: string, options: EntropostOptions = {}) {
    if (apiKey.trim() === '') throw new TypeError('Entropost: an API key is required')
    const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
    // Called through a closure so the global fetch is never invoked with this client as `this`,
    // which Workers and browsers refuse.
    const fetcher = options.fetch ?? (async (input, init) => globalThis.fetch(input, init))
    this.emails = new Emails(async (method, path, init) =>
      request(fetcher, `${baseUrl}${path}`, apiKey, method, init),
    )
  }
}

type Requester = <T>(method: 'GET' | 'POST', path: string, init?: RequestExtras) => Promise<T>

interface RequestExtras {
  body?: unknown
  headers?: Record<string, string>
}

/** The `emails` resource of {@link Entropost}. */
export class Emails {
  readonly #request: Requester

  /** @internal Made by {@link Entropost}. */
  constructor(requester: Requester) {
    this.#request = requester
  }

  /**
   * Sends one message, or schedules it when `scheduledAt` is given. Resolves on HTTP 200 and on
   * HTTP 202; a 202 result carries `warning` and must not be sent again. Rejects with
   * {@link EntropostError} on any error answer.
   */
  async send(params: SendParams, options: SendOptions = {}): Promise<SendResult> {
    return this.#request<SendResult>('POST', '/v1/transactional/send', {
      body: await sendBody(params),
      headers: idempotencyHeaders(options),
    })
  }

  /**
   * Sends 1 to 100 messages in one request. Every email is checked before any is sent (a bad one
   * rejects the whole call with a 400 naming its index), and the batch must fit the key's budget
   * (else a 429). Then each is sent in order and answered on its own in `data`: an item with
   * `error` was not sent, the others were.
   */
  async batch(params: SendParams[], options: SendOptions = {}): Promise<BatchResult> {
    return this.#request<BatchResult>('POST', '/v1/transactional/send/batch', {
      body: await Promise.all(params.map(sendBody)),
      headers: idempotencyHeaders(options),
    })
  }

  /**
   * Cancels a scheduled send before it is due and returns it, now `canceled`. Rejects with a 409
   * {@link EntropostError} once the send is no longer scheduled. Needs a full-access key.
   */
  async cancel(id: string): Promise<SendSummary> {
    return this.#request<SendSummary>(
      'POST',
      `/v1/transactional/sends/${encodeURIComponent(id)}/cancel`,
    )
  }

  /** Reads one send with its events and deliveries. Needs a full-access key. */
  async get(id: string): Promise<Send> {
    return this.#request<Send>('GET', `/v1/transactional/sends/${encodeURIComponent(id)}`)
  }

  /** Reads one page of the send log, newest first. Needs a full-access key. */
  async list(params: ListParams = {}): Promise<ListResult> {
    const query = new URLSearchParams()
    if (params.lastEvent !== undefined) query.set('last_event', params.lastEvent)
    if (params.keyId !== undefined) query.set('key_id', params.keyId)
    if (params.tag !== undefined) query.set('tag', `${params.tag.name}:${params.tag.value}`)
    if (params.q !== undefined) query.set('q', params.q)
    if (params.limit !== undefined) query.set('limit', String(params.limit))
    if (params.cursor !== undefined) query.set('cursor', params.cursor)
    const search = query.toString()
    return this.#request<ListResult>('GET', `/v1/transactional/sends${search ? `?${search}` : ''}`)
  }

  /**
   * Yields every send that matches `params`, following `next_cursor` page by page.
   *
   * @example
   *   for await (const send of entropost.emails.iterate({ lastEvent: 'email.bounced' })) {
   *     console.log(send.id, send.to)
   *   }
   */
  async *iterate(params: ListParams = {}): AsyncGenerator<SendSummary, void, undefined> {
    let cursor = params.cursor
    do {
      // oxlint-disable-next-line no-await-in-loop -- each page is asked for with the cursor the page before returned
      const page = await this.list({ ...params, cursor })
      yield* page.sends
      cursor = page.next_cursor
    } while (cursor !== undefined && cursor !== '')
  }
}

interface WireAttachment {
  filename: string
  content_base64: string
  content_type?: string
}

interface WireSendBody {
  from: Address
  to?: Address[]
  cc?: Address[]
  bcc?: Address[]
  reply_to?: Address
  subject: string
  text?: string
  html?: string
  attachments?: WireAttachment[]
  tags?: Tag[]
  scheduled_at?: string
}

function idempotencyHeaders(options: SendOptions): Record<string, string> {
  return options.idempotencyKey === undefined ? {} : { 'Idempotency-Key': options.idempotencyKey }
}

/**
 * Builds the wire body of a send, leaving unset optionals out (the server refuses unknown fields).
 * A `react` element is rendered here into `html` and, unless `text` is given, `text`.
 */
async function sendBody(params: SendParams): Promise<WireSendBody> {
  const body: WireSendBody = { from: toAddress(params.from), subject: params.subject }
  if (params.to !== undefined) body.to = toAddresses(params.to)
  if (params.cc !== undefined) body.cc = toAddresses(params.cc)
  if (params.bcc !== undefined) body.bcc = toAddresses(params.bcc)
  if (params.replyTo !== undefined) body.reply_to = toAddress(params.replyTo)
  if (params.text !== undefined) body.text = params.text
  if (params.html !== undefined) body.html = params.html
  if (params.react !== undefined) {
    if (params.html !== undefined)
      throw new TypeError('Entropost: give `react` or `html`, not both')
    const { render } = await import('@react-email/render').catch((err: unknown) => {
      throw new Error(
        'Entropost: sending `react` needs @react-email/render; install it with `npm install @react-email/render`',
        { cause: err },
      )
    })
    body.html = await render(params.react)
    body.text ??= await render(params.react, { plainText: true })
  }
  if (params.attachments !== undefined) body.attachments = params.attachments.map(toWireAttachment)
  if (params.tags !== undefined) body.tags = params.tags.map(({ name, value }) => ({ name, value }))
  if (params.scheduledAt !== undefined) {
    body.scheduled_at =
      typeof params.scheduledAt === 'string' ? params.scheduledAt : params.scheduledAt.toISOString()
  }
  return body
}

function toAddresses(input: AddressInput | AddressInput[]): Address[] {
  return Array.isArray(input) ? input.map(toAddress) : [toAddress(input)]
}

const NAMED_ADDRESS = /^(.*?)\s*<([^<>]+)>$/

/**
 * Reads `"a@example.org"`, `"Ada <a@example.org>"` or `"\"Ada L.\" <a@example.org>"` into an
 * {@link Address}; an {@link Address} is passed through with an empty name dropped.
 */
export function toAddress(input: AddressInput): Address {
  if (typeof input !== 'string') {
    return input.name ? { email: input.email, name: input.name } : { email: input.email }
  }
  const trimmed = input.trim()
  const match = NAMED_ADDRESS.exec(trimmed)
  if (!match) return { email: trimmed }
  const name = (match[1] ?? '').trim().replace(/^"(.*)"$/, '$1')
  const email = (match[2] ?? '').trim()
  return name ? { email, name } : { email }
}

function toWireAttachment(attachment: Attachment): WireAttachment {
  const { content } = attachment
  const wire: WireAttachment = {
    filename: attachment.filename,
    content_base64:
      typeof content === 'string'
        ? content
        : encodeBase64(content instanceof Uint8Array ? content : new Uint8Array(content)),
  }
  if (attachment.contentType !== undefined) wire.content_type = attachment.contentType
  return wire
}

async function request<T>(
  fetcher: typeof fetch,
  url: string,
  apiKey: string,
  method: 'GET' | 'POST',
  extras: RequestExtras = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${apiKey}`,
    ...extras.headers,
  }
  let body: string | undefined
  if (extras.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(extras.body)
  }
  const response = await fetcher(url, { method, headers, body })
  if (!response.ok) throw await errorFrom(response)
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the body is the API's documented answer for this endpoint; each method names that shape as T
  return (await response.json()) as T
}

/** Reads an error answer: `{"error":{"code","message"}}`, or what is there when it is not that. */
async function errorFrom(response: Response): Promise<EntropostError> {
  const text = await response.text()
  let code = 'unknown_error'
  let message = text.trim() || response.statusText || `HTTP ${response.status}`
  const parsed = parseJSON(text)
  if (isRecord(parsed) && isRecord(parsed.error)) {
    if (typeof parsed.error.code === 'string') code = parsed.error.code
    if (typeof parsed.error.message === 'string') message = parsed.error.message
  }
  return new EntropostError({
    status: response.status,
    code,
    message,
    retryAfter: retryAfterSeconds(response.headers.get('Retry-After')),
  })
}

function parseJSON(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Reads `Retry-After` as seconds: either delay-seconds or an HTTP date. */
function retryAfterSeconds(header: string | null): number | undefined {
  if (header === null || header.trim() === '') return undefined
  if (/^\d+$/.test(header.trim())) return Number(header.trim())
  const at = Date.parse(header)
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - Date.now()) / 1000))
}
