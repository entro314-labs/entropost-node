# @entro314labs/entropost

A client for the Entropost transactional email API. No runtime dependencies: it uses the global
`fetch` and WebCrypto, so it runs on Node 20+, Bun, Deno and Cloudflare Workers.

## Install

```sh
npm install @entro314labs/entropost
```

## Send

```ts
import { Entropost, EntropostError } from '@entro314labs/entropost'

const entropost = new Entropost(process.env.ENTROPOST_API_KEY!) // eptx_…

const sent = await entropost.emails.send(
  {
    from: 'Example <receipts@example.com>',
    to: ['Ada <ada@example.org>', { email: 'grace@example.org', name: 'Grace' }],
    replyTo: 'help@example.com',
    subject: 'Your receipt',
    text: 'Thanks for your order.',
    html: '<p>Thanks for your order.</p>',
    attachments: [{ filename: 'receipt.pdf', content: pdfBytes, contentType: 'application/pdf' }],
  },
  { idempotencyKey: `receipt-${order.id}` },
)

if (sent.warning) {
  // HTTP 202: accepted, but not confirmed as sent. Do not send again.
  console.warn(sent.status, sent.warning)
}
```

Addresses are `"a@example.org"`, `"Name <a@example.org>"` or `{ email, name }`. Attachment
`content` is a `Uint8Array`, an `ArrayBuffer`, or a string that is already base64.

Error answers reject with `EntropostError`:

```ts
try {
  await entropost.emails.send(params)
} catch (error) {
  if (error instanceof EntropostError && error.code === 'rate_limited') {
    // error.status === 429; error.retryAfter is set when the server sent Retry-After
  }
  throw error
}
```

A 429 always carries `Retry-After`, so `error.retryAfter` is set on every rate-limit error.

Options: `new Entropost(apiKey, { baseUrl: 'https://api.entropost.com', fetch })`.

### Tags and scheduled sends

```ts
const scheduled = await entropost.emails.send({
  from: 'receipts@example.com',
  to: 'ada@example.org',
  subject: 'Your trial ends tomorrow',
  text: '…',
  tags: [{ name: 'category', value: 'trial' }], // filter the log, ride every webhook
  scheduledAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // or an RFC 3339 string, at most 30 days ahead
})
// scheduled.status === 'scheduled'

await entropost.emails.cancel(scheduled.id) // the send, now 'canceled'; a 409 once it has gone out
```

### Batch

Up to 100 emails in one request. Every email is checked before any is sent (a bad one rejects the
call with a 400 naming its index) and the batch must fit the key's budget (else a 429). Each email
is then answered on its own:

```ts
const { data } = await entropost.emails.batch([email1, email2], { idempotencyKey: 'import-77' })
for (const item of data) {
  if (item.error) console.error(item.index, item.error.code, item.error.message)
  else console.log(item.index, item.id, item.status)
}
```

### React Email

Pass a React element as `react` instead of `html`; it is rendered with `@react-email/render`, which
you install yourself (`npm install @react-email/render react react-dom`). The plain-text part is
rendered from the same element unless you give `text`. `react` and `html` together are refused.

```tsx
import { Receipt } from './emails/receipt.js'

await entropost.emails.send({
  from: 'receipts@example.com',
  to: 'ada@example.org',
  subject: 'Your receipt',
  react: <Receipt order={order} />,
})
```

The core stays dependency-free: `@react-email/render` is loaded only when `react` is used.

## Read sends (full-access keys)

```ts
const send = await entropost.emails.get(sent.id) // with events and per-recipient deliveries

const page = await entropost.emails.list({
  lastEvent: 'email.bounced',
  tag: { name: 'category', value: 'receipt' },
  limit: 100,
})

for await (const send of entropost.emails.iterate({ q: 'ada@example.org' })) {
  console.log(send.id, send.last_event)
}
```

A sending-only key gets `EntropostError` with `status` 403 and `code` `forbidden` here.

## Verify webhooks

Pass the raw request body (not re-serialized JSON), the request headers and the endpoint's
`whsec_…` secret. Deliveries older or newer than five minutes are refused.

```ts
import { verifyWebhook, WebhookVerificationError } from '@entro314labs/entropost'

// Cloudflare Workers, Bun, Deno, or any fetch-style handler
export default {
  async fetch(request: Request, env: { ENTROPOST_WEBHOOK_SECRET: string }) {
    try {
      const event = await verifyWebhook(await request.text(), request.headers, env.ENTROPOST_WEBHOOK_SECRET)
      if (event.type === 'email.bounced') {
        // event.data.recipient, event.data.dsn, event.data.detail
      }
      if (event.type === 'email.received') {
        // mail that reached your mailbox: event.data.recipients, event.data.from, event.data.text
      }
      return new Response(null, { status: 204 })
    } catch (error) {
      if (error instanceof WebhookVerificationError) return new Response(null, { status: 400 })
      throw error
    }
  },
}
```

With Express, read the body raw: `app.post('/hooks', express.raw({ type: 'application/json' }), …)`
and pass `req.body` (a Buffer) and `req.headers`.

`webhook-id` is the same across retries of one delivery; use it to drop duplicates.
On a send's event, `event.data.tags` carries the send's tags and `event.data.scheduled_at` is set for
a scheduled send. An `email.received` event has a shape of its own, so check `event.type` before
reading `event.data`.

## Nodemailer

`@entro314labs/entropost/nodemailer` is a Nodemailer transport that sends through the API instead of SMTP
(`npm install nodemailer`).

```ts
import { createEntropostTransport } from '@entro314labs/entropost/nodemailer'
import nodemailer from 'nodemailer'

const transporter = nodemailer.createTransport(createEntropostTransport({ apiKey: process.env.ENTROPOST_API_KEY! }))

const info = await transporter.sendMail({
  from: 'Example <receipts@example.com>',
  to: 'ada@example.org',
  subject: 'Your receipt',
  text: 'Thanks for your order.',
  attachments: [{ filename: 'receipt.pdf', content: pdfBuffer }],
  headers: { 'Idempotency-Key': `receipt-${order.id}` }, // passed on as the idempotency key
})
// info.messageId is the Entropost send id; info.status, info.warning as from emails.send
```

It maps `from`, `to`, `cc`, `bcc`, `replyTo`, `subject`, `text`, `html` and `attachments`.
Bodies and attachments must be in memory: a string or a Buffer (attachment strings may set
`encoding: 'base64'`). `path`, `href`, streams, inline `cid` attachments, other headers, and
options the API has no field for (`amp`, `icalEvent`, `alternatives`, `list`, `inReplyTo`,
`references`, `raw`, …) are refused with an error rather than dropped. API errors reject
`sendMail` with `EntropostError`.

## Auth.js

`@entro314labs/entropost/authjs` is an email provider for Auth.js (`@auth/core`, NextAuth v5). It sends a
plain sign-in email with the link, as text and as simple HTML. Email sign-in needs a database
adapter.

```ts
import Entropost from '@entro314labs/entropost/authjs'
import NextAuth from 'next-auth'

export const { handlers, auth, signIn } = NextAuth({
  adapter,
  providers: [Entropost({ apiKey: process.env.ENTROPOST_API_KEY!, from: 'Example <login@example.com>' })],
})
```

The provider's id is `entropost`: `signIn('entropost', { email })`. Options: `apiKey`, `from` (an
address on the key's domain), and optionally `baseUrl` and `fetch`.
