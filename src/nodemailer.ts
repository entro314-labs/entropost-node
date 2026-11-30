// Nodemailer's types are written against Node's (its errors extend NodeJS.ErrnoException), and
// Nodemailer only runs on Node.
/// <reference types="node" />
import type { Transport } from 'nodemailer'

import { Entropost } from './client.js'
import type { EntropostOptions } from './client.js'
import type { Address, Attachment, SendParams, SendResult } from './types.js'

/** Options of {@link createEntropostTransport}. */
export interface EntropostTransportOptions extends EntropostOptions {
  /** A transactional API key (`eptx_…`) from the dashboard. */
  apiKey: string
}

/** What `sendMail` resolves with: the send's answer, plus the fields Nodemailer callers read. */
export type EntropostSentMessageInfo = SendResult & {
  /** The Entropost send id (the same as `id`), not the message's `Message-ID` header. */
  messageId: string
  envelope: { from: string | false; to: string[] }
}

type MailMessage = Parameters<Transport<EntropostSentMessageInfo>['send']>[0]
type MailData = MailMessage['data']
type MailAddress = NonNullable<ReturnType<MailMessage['message']['getAddresses']>['to']>[number]
type MailAttachment = NonNullable<MailData['attachments']>[number]
type MailHeaders = NonNullable<MailData['headers']>

/** Message options the API has no field for; a message that sets one is refused, not cut down. */
const UNSUPPORTED = [
  'raw',
  'amp',
  'watchHtml',
  'icalEvent',
  'alternatives',
  'list',
  'inReplyTo',
  'references',
  'otp',
] as const

/**
 * A Nodemailer transport that sends through the Entropost API instead of SMTP.
 *
 * It maps `from`, `to`, `cc`, `bcc`, `replyTo`, `subject`, `text`, `html` and `attachments`, and
 * passes an `Idempotency-Key` header on as the send's idempotency key. Bodies and attachments must
 * be in memory (a string or a Buffer): `path`, `href`, streams and inline `cid` attachments are
 * refused, as are other headers and options the API cannot carry.
 *
 * @example
 *   import nodemailer from 'nodemailer'
 *   import { createEntropostTransport } from '@entro314labs/entropost/nodemailer'
 *
 *   const transporter = nodemailer.createTransport(
 *     createEntropostTransport({ apiKey: process.env.ENTROPOST_API_KEY! }),
 *   )
 *   const info = await transporter.sendMail({ from, to, subject, text })
 */
export function createEntropostTransport(
  options: EntropostTransportOptions,
): Transport<EntropostSentMessageInfo> {
  const { apiKey, ...clientOptions } = options
  const client = new Entropost(apiKey, clientOptions)
  return {
    name: 'Entropost',
    version: '0.2.0',
    send(mail, callback) {
      void (async () => {
        let info: EntropostSentMessageInfo
        try {
          info = await deliver(client, mail)
        } catch (err) {
          callback(err instanceof Error ? err : new Error(String(err)))
          return
        }
        callback(null, info)
      })()
    },
  }
}

async function deliver(client: Entropost, mail: MailMessage): Promise<EntropostSentMessageInfo> {
  const { params, idempotencyKey } = toSend(mail)
  const result = await client.emails.send(params, { idempotencyKey })
  return { ...result, messageId: result.id, envelope: mail.message.getEnvelope() }
}

/** Reads Nodemailer's message into a send, refusing what the API cannot carry. */
function toSend(mail: MailMessage): { params: SendParams; idempotencyKey?: string } {
  const { data } = mail
  for (const key of UNSUPPORTED) {
    const value = data[key]
    if (value !== undefined && !(Array.isArray(value) && value.length === 0)) {
      throw new TypeError(`Entropost transport: the API does not support \`${key}\``)
    }
  }
  const addresses = mail.message.getAddresses()
  const [from] = mailboxes(addresses.from)
  if (from === undefined) throw new TypeError('Entropost transport: `from` is required')
  const [replyTo] = mailboxes(addresses['reply-to'])
  const params: SendParams = { from, subject: data.subject ?? '' }
  const to = mailboxes(addresses.to)
  const cc = mailboxes(addresses.cc)
  const bcc = mailboxes(addresses.bcc)
  if (to.length > 0) params.to = to
  if (cc.length > 0) params.cc = cc
  if (bcc.length > 0) params.bcc = bcc
  if (replyTo !== undefined) params.replyTo = replyTo
  const text = bodyOf(data.text, 'text')
  const html = bodyOf(data.html, 'html')
  if (text !== undefined) params.text = text
  if (html !== undefined) params.html = html
  if (data.attachments !== undefined && data.attachments.length > 0) {
    params.attachments = data.attachments.map(toAttachment)
  }
  return { params, idempotencyKey: idempotencyKeyOf(data.headers) }
}

/** Flattens parsed address headers (groups included) into mailboxes. */
function mailboxes(list: MailAddress[] | undefined): Address[] {
  return (list ?? []).flatMap((entry): Address[] => {
    if (entry.group !== undefined) return mailboxes(entry.group)
    if (entry.address === undefined || entry.address === '') return []
    return [entry.name ? { email: entry.address, name: entry.name } : { email: entry.address }]
  })
}

function bodyOf(value: MailData['text'], field: 'text' | 'html'): string | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'string') return value
  if (value instanceof Uint8Array) return new TextDecoder().decode(value)
  throw new TypeError(
    `Entropost transport: \`${field}\` must be a string or a Buffer; paths, URLs and streams are not supported`,
  )
}

function toAttachment(attachment: MailAttachment, index: number): Attachment {
  const where = `Entropost transport: attachment ${index}`
  if (attachment.path || attachment.href) {
    throw new TypeError(`${where}: give its content in memory, not a \`path\` or \`href\``)
  }
  if (attachment.raw !== undefined) throw new TypeError(`${where}: \`raw\` is not supported`)
  if (attachment.cid !== undefined)
    throw new TypeError(`${where}: inline (\`cid\`) attachments are not supported`)
  if (typeof attachment.filename !== 'string' || attachment.filename === '') {
    throw new TypeError(`${where}: a \`filename\` is required`)
  }
  const result: Attachment = {
    filename: attachment.filename,
    content: contentOf(attachment, where),
  }
  if (attachment.contentType !== undefined) result.contentType = attachment.contentType
  return result
}

function contentOf(attachment: MailAttachment, where: string): Uint8Array | string {
  const { content, encoding } = attachment
  if (content instanceof Uint8Array) return content
  if (typeof content !== 'string') {
    throw new TypeError(
      `${where}: \`content\` must be a string or a Buffer; streams are not supported`,
    )
  }
  if (encoding === 'base64') return content
  if (encoding === undefined || /^utf-?8$/i.test(encoding)) return new TextEncoder().encode(content)
  throw new TypeError(`${where}: encoding \`${encoding}\` is not supported; use base64 or a Buffer`)
}

/**
 * Finds the `Idempotency-Key` header in any of the shapes Nodemailer takes headers in, and refuses
 * every other header: the API does not set custom headers.
 */
function idempotencyKeyOf(headers: MailHeaders | undefined): string | undefined {
  let entries: Array<[string, unknown]>
  if (headers === undefined) entries = []
  else if (Array.isArray(headers)) entries = headers.map(({ key, value }) => [key, value])
  else if (typeof headers.key === 'string' && 'value' in headers)
    entries = [[headers.key, headers.value]]
  else entries = Object.entries(headers)
  let key: string | undefined
  for (const [name, value] of entries) {
    if (name.toLowerCase() !== 'idempotency-key') {
      throw new TypeError(`Entropost transport: the API does not set custom headers (\`${name}\`)`)
    }
    if (typeof value !== 'string') {
      throw new TypeError('Entropost transport: the `Idempotency-Key` header must be a string')
    }
    key = value
  }
  return key
}
