import type { ReactElement } from 'react'

import type { ErrorCode } from './errors.js'

/** A mailbox: an address with an optional display name. */
export interface Address {
  email: string
  name?: string
}

/**
 * An address as the send call accepts it: `"a@example.org"`, `"Ada <a@example.org>"`, or an
 * {@link Address}.
 */
export type AddressInput = string | Address

/** A file attached to a send. */
export interface Attachment {
  filename: string
  /** The file's bytes, or a string that is already base64-encoded. */
  content: Uint8Array | ArrayBuffer | string
  /** The file's media type; the server uses `application/octet-stream` when it is left out. */
  contentType?: string
}

/**
 * A label of the program's own on a send. `name` and `value` are 1 to 256 letters, digits, `_` or
 * `-`; a send carries up to 10 tags, each name once. Tags filter the send log and ride every
 * webhook payload about the send.
 */
export interface Tag {
  name: string
  value: string
}

/**
 * What `emails.send` and `emails.batch` take. Give at least one of `to`, `cc` or `bcc`, and `text`,
 * `html` or `react`.
 */
export interface SendParams {
  from: AddressInput
  to?: AddressInput | AddressInput[]
  cc?: AddressInput | AddressInput[]
  bcc?: AddressInput | AddressInput[]
  replyTo?: AddressInput
  subject: string
  text?: string
  html?: string
  /**
   * A React Email element, rendered to `html` (and to `text` when `text` is not given) with
   * `@react-email/render`, which must be installed. Cannot be combined with `html`.
   */
  react?: ReactElement
  attachments?: Attachment[]
  tags?: Tag[]
  /**
   * Sends the email later: in the future and at most 30 days ahead. A string must be RFC 3339. The
   * answer's status is then `scheduled`; cancel it with `emails.cancel` before it is due.
   */
  scheduledAt?: Date | string
}

/** Per-call options of `emails.send` and `emails.batch`. */
export interface SendOptions {
  /**
   * Makes a retried send safe: a second send with the same key (and the same API key) returns the
   * first attempt instead of sending again. At most 200 characters for a send; at most 196 for a
   * batch, whose email `i` is retried safely as `key:i`.
   */
  idempotencyKey?: string
}

/** The type of a send's event, which is also the type of the webhook delivery about it. */
export type EventType =
  | 'email.scheduled'
  | 'email.canceled'
  | 'email.sent'
  | 'email.failed'
  | 'email.uncertain'
  | 'email.delivered'
  | 'email.delivery_delayed'
  | 'email.bounced'

/** A send's own state at the mail server. */
export type SendStatus = 'scheduled' | 'canceled' | 'processing' | 'sent' | 'failed' | 'uncertain'

/** What one recipient's mail server reported. */
export type DeliveryStatus = 'delivered' | 'deferred' | 'bounced'

/** The answer to `emails.send`. */
export interface SendResult {
  id: string
  /**
   * `sent` when the mail server took the message, `scheduled` when `scheduledAt` was given. On an
   * accepted-but-unconfirmed answer (HTTP 202) this is `sent` (an earlier attempt with the same
   * idempotency key already went out), `scheduled` (an earlier attempt already scheduled it),
   * `processing` or `uncertain`, and `warning` says what it means.
   */
  status: Exclude<SendStatus, 'failed' | 'canceled'>
  subject: string
  error?: string
  /** Set on an HTTP 202 answer. Do not send again: the message may already be on its way. */
  warning?: string
  created_at: string
  sent_at?: string
}

/** One email of a batch that was sent (or scheduled, or accepted unconfirmed: see `warning`). */
export type BatchSent = { index: number; error?: undefined } & Omit<SendResult, 'error'>

/** One email of a batch that was not sent; the others were still tried. */
export interface BatchFailed {
  index: number
  error: { code: ErrorCode | (string & {}); message: string }
  id?: undefined
}

/**
 * One email's outcome in a batch, by its `index` in the request. Narrow it on `error`:
 *
 * @example
 *   for (const item of result.data) {
 *     if (item.error) console.error(item.index, item.error.code)
 *     else console.log(item.index, item.id, item.status)
 *   }
 */
export type BatchItem = BatchSent | BatchFailed

/** The answer to `emails.batch`: one item per email, in request order. */
export interface BatchResult {
  data: BatchItem[]
}

/** One send as the send log lists it. */
export interface SendSummary {
  id: string
  domain_id: string
  api_key_id?: string
  key_name: string
  from: string
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  status: SendStatus
  error?: string
  created_at: string
  sent_at?: string
  /** When a scheduled send is (or was) due. */
  scheduled_at?: string
  tags: Tag[]
  /** The type of the send's latest event, or `""` before it has one. */
  last_event: EventType | ''
}

/** One change in a send's fate. */
export interface SendEvent {
  id: string
  email_id: string
  type: EventType
  recipient?: string
  dsn?: string
  detail?: string
  occurred_at: string
}

/** What the mail server's log reported for one recipient. */
export interface Delivery {
  recipient: string
  status: DeliveryStatus
  dsn: string
  reason: string
  reported_at: string
}

/** One send with its events and per-recipient deliveries, as `emails.get` returns it. */
export interface Send extends SendSummary {
  events: SendEvent[]
  deliveries: Delivery[]
}

/** Filters of `emails.list` and `emails.iterate`. */
export interface ListParams {
  /** Keeps sends whose latest event is this type; `"none"` keeps sends without one yet. */
  lastEvent?: EventType | 'none'
  /** Keeps sends made with this API key (its id). */
  keyId?: string
  /** Keeps sends that carry this tag. */
  tag?: Tag
  /** Matches the subject, the From or any recipient, case-insensitively. */
  q?: string
  /** Page size, 1 to 100; the server's default is 50. */
  limit?: number
  /** The `next_cursor` of the page before. */
  cursor?: string
}

/** A page of the send log, newest first. */
export interface ListResult {
  sends: SendSummary[]
  /** Present when there may be more sends; pass it as `cursor` for the next page. */
  next_cursor?: string
}

/** What a webhook delivery says about the send. */
export interface WebhookEventData {
  email_id: string
  from: string
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  key_name: string
  tags: Tag[]
  created_at: string
  /** When a scheduled send is due. */
  scheduled_at?: string
  /** The recipient a delivery event is about. */
  recipient?: string
  /** The mail server's status code for that recipient. */
  dsn?: string
  /** The mail server's reply, the error a failed or uncertain send met, or when a send is due. */
  detail?: string
}

/** A file that came with a received message. */
export interface ReceivedAttachment {
  id: string
  filename: string
  content_type: string
  size_bytes: number
}

/**
 * What an `email.received` delivery says about the message. The sender is whoever the message says
 * it is; treat its text as a stranger's.
 */
export interface ReceivedEmailData {
  email_id: string
  /** The hosted mailbox the endpoint listens to. */
  mailbox: string
  /** Where the message was delivered, with what follows the `+`; right for forwarded mail too. */
  recipients: string[]
  from: string
  from_name: string
  to: string[]
  cc: string[]
  subject: string
  message_id?: string
  /** The text part, or the HTML read as lines. */
  text: string
  /** The text was longer than the server sends, and was cut. */
  text_truncated: boolean
  attachments: ReceivedAttachment[]
  received_at: string
}

/** A webhook delivery about a send. */
export interface SendWebhookEvent {
  type: EventType
  created_at: string
  data: WebhookEventData
}

/** A webhook delivery about mail that reached a hosted mailbox. */
export interface ReceivedWebhookEvent {
  type: 'email.received'
  created_at: string
  data: ReceivedEmailData
}

/** The body of a webhook delivery; `type` tells which kind it is. */
export type WebhookEvent = SendWebhookEvent | ReceivedWebhookEvent
