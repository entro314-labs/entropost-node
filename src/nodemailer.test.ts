/// <reference types="vitest/globals" />
/// <reference types="node" />
import { createTransport } from 'nodemailer'

import { EntropostError } from './errors.js'
import { createEntropostTransport } from './nodemailer.js'

const BASE = 'https://api.example.test'

const sendAnswer = {
  id: '6f1c3a52-0000-4000-8000-000000000001',
  status: 'sent',
  subject: 'Receipt',
  created_at: '2026-11-25T10:00:00Z',
}

/** A Nodemailer transporter over the Entropost transport, recording each request it makes. */
function transporter(answer: Response = Response.json(sendAnswer)) {
  const sent: RequestInit[] = []
  // oxlint-disable-next-line typescript/require-await -- the stub records and answers at once; promise-function-async rules out the non-async form
  const fetcher: typeof fetch = async (_input, init = {}) => {
    sent.push(init)
    return answer
  }
  const transport = createTransport(
    createEntropostTransport({ apiKey: 'eptx_test', baseUrl: BASE, fetch: fetcher }),
  )
  return { transport, sent }
}

function bodyOf(init: RequestInit | undefined): unknown {
  return typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
}

describe(createEntropostTransport, () => {
  it('maps a Nodemailer message onto a send', async () => {
    const { transport, sent } = transporter()
    const info = await transport.sendMail({
      from: '"Example Receipts" <receipts@example.com>',
      to: 'Ada <ada@example.org>, grace@example.org',
      cc: [{ name: 'Audit', address: 'audit@example.com' }],
      bcc: 'archive@example.com',
      replyTo: 'help@example.com',
      subject: 'Receipt',
      text: 'Thanks',
      html: Buffer.from('<p>Thanks</p>'),
      headers: { 'Idempotency-Key': 'order-42' },
      attachments: [
        {
          filename: 'a.bin',
          content: Buffer.from([0, 1, 2, 255]),
          contentType: 'application/octet-stream',
        },
        { filename: 'b.txt', content: 'hi' },
        {
          filename: 'c.pdf',
          content: 'JVBERi0=',
          encoding: 'base64',
          contentType: 'application/pdf',
        },
      ],
    })

    expect(new Headers(sent[0]?.headers).get('Idempotency-Key')).toBe('order-42')
    expect(bodyOf(sent[0])).toStrictEqual({
      from: { email: 'receipts@example.com', name: 'Example Receipts' },
      to: [{ email: 'ada@example.org', name: 'Ada' }, { email: 'grace@example.org' }],
      cc: [{ email: 'audit@example.com', name: 'Audit' }],
      bcc: [{ email: 'archive@example.com' }],
      reply_to: { email: 'help@example.com' },
      subject: 'Receipt',
      text: 'Thanks',
      html: '<p>Thanks</p>',
      attachments: [
        { filename: 'a.bin', content_base64: 'AAEC/w==', content_type: 'application/octet-stream' },
        { filename: 'b.txt', content_base64: 'aGk=' },
        { filename: 'c.pdf', content_base64: 'JVBERi0=', content_type: 'application/pdf' },
      ],
    })
    expect(info).toMatchObject({
      ...sendAnswer,
      messageId: sendAnswer.id,
      envelope: {
        from: 'receipts@example.com',
        to: ['ada@example.org', 'grace@example.org', 'audit@example.com', 'archive@example.com'],
      },
    })
  })

  it('sends no Idempotency-Key without the header', async () => {
    const { transport, sent } = transporter()
    await transport.sendMail({
      from: 'a@example.com',
      to: 'b@example.org',
      subject: 's',
      text: 't',
    })
    expect(new Headers(sent[0]?.headers).get('Idempotency-Key')).toBeNull()
  })

  it.each([
    ['an attachment path', { attachments: [{ filename: 'a.pdf', path: './receipt.pdf' }] }, /path/],
    [
      'an attachment href',
      { attachments: [{ filename: 'a.pdf', href: 'https://example.com/a' }] },
      /href/,
    ],
    [
      'an inline attachment',
      { attachments: [{ filename: 'a.png', content: 'x', cid: 'logo' }] },
      /cid/,
    ],
    ['a nameless attachment', { attachments: [{ content: 'x' }] }, /filename/],
    ['a custom header', { headers: { 'X-Campaign': 'c1' } }, /X-Campaign/],
    ['an html path', { html: { path: '/tmp/body.html' } }, /html/],
    ['an AMP part', { amp: '<!doctype html><html ⚡4email></html>' }, /amp/],
  ])('refuses %s without sending', async (_name, extra, message) => {
    const { transport, sent } = transporter()
    await expect(
      transport.sendMail({
        from: 'a@example.com',
        to: 'b@example.org',
        subject: 's',
        text: 't',
        ...extra,
      }),
    ).rejects.toThrow(message)
    expect(sent).toHaveLength(0)
  })

  it('rejects with the API error', async () => {
    const { transport } = transporter(
      Response.json({ error: { code: 'forbidden', message: 'key revoked' } }, { status: 403 }),
    )
    const error: unknown = await transport
      .sendMail({ from: 'a@example.com', to: 'b@example.org', subject: 's', text: 't' })
      .catch((err: unknown) => err)
    expect(error).toBeInstanceOf(EntropostError)
    expect(error).toMatchObject({ status: 403, code: 'forbidden', message: 'key revoked' })
  })
})
