/// <reference types="vitest/globals" />
import { createElement } from 'react'

import { Entropost, toAddress } from './client.js'
import { EntropostError } from './errors.js'

const BASE = 'https://api.example.test'
const KEY = `eptx_${'ab'.repeat(32)}`

interface SentRequest {
  url: string
  init: RequestInit
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })

/** A client whose fetch records each request and answers with the next of `answers`. */
function client(...answers: Response[]) {
  const sent: SentRequest[] = []
  // oxlint-disable-next-line typescript/require-await -- the stub records and answers at once; promise-function-async rules out the non-async form
  const fetcher: typeof fetch = async (input, init = {}) => {
    sent.push({ url: input instanceof Request ? input.url : String(input), init })
    const answer = answers.shift()
    if (!answer) throw new Error('no answer left')
    return answer
  }
  return { entropost: new Entropost(KEY, { baseUrl: `${BASE}/`, fetch: fetcher }), sent }
}

function headerOf(request: SentRequest | undefined, name: string): string | null {
  return new Headers(request?.init.headers).get(name)
}

function bodyOf(request: SentRequest | undefined): unknown {
  const body = request?.init.body
  return typeof body === 'string' ? JSON.parse(body) : undefined
}

const sendAnswer = {
  id: '6f1c3a52-0000-4000-8000-000000000001',
  status: 'sent',
  subject: 'Receipt',
  created_at: '2026-11-25T10:00:00Z',
  sent_at: '2026-11-25T10:00:01Z',
}

describe('emails.send', () => {
  it('posts the wire body with only the fields that were set', async () => {
    const { entropost, sent } = client(json(200, sendAnswer))
    const result = await entropost.emails.send(
      {
        from: 'Example <receipts@example.com>',
        to: ['"Ada L." <a@example.org>', { email: 'b@example.org' }],
        bcc: 'audit@example.com',
        replyTo: { email: 'help@example.com', name: 'Help' },
        subject: 'Receipt',
        text: 'Thanks',
        attachments: [
          {
            filename: 'a.bin',
            content: new Uint8Array([0, 1, 2, 255]),
            contentType: 'application/octet-stream',
          },
          { filename: 'b.txt', content: new TextEncoder().encode('hi').buffer },
          { filename: 'c.pdf', content: 'JVBERi0=', contentType: 'application/pdf' },
        ],
      },
      { idempotencyKey: 'order-42' },
    )

    expect(result).toEqual(sendAnswer)
    expect(sent).toHaveLength(1)
    expect(sent[0]?.url).toBe(`${BASE}/v1/transactional/send`)
    expect(sent[0]?.init.method).toBe('POST')
    expect(headerOf(sent[0], 'Authorization')).toBe(`Bearer ${KEY}`)
    expect(headerOf(sent[0], 'Idempotency-Key')).toBe('order-42')
    expect(headerOf(sent[0], 'Content-Type')).toBe('application/json')
    expect(bodyOf(sent[0])).toStrictEqual({
      from: { email: 'receipts@example.com', name: 'Example' },
      to: [{ email: 'a@example.org', name: 'Ada L.' }, { email: 'b@example.org' }],
      bcc: [{ email: 'audit@example.com' }],
      reply_to: { email: 'help@example.com', name: 'Help' },
      subject: 'Receipt',
      text: 'Thanks',
      attachments: [
        { filename: 'a.bin', content_base64: 'AAEC/w==', content_type: 'application/octet-stream' },
        { filename: 'b.txt', content_base64: 'aGk=' },
        { filename: 'c.pdf', content_base64: 'JVBERi0=', content_type: 'application/pdf' },
      ],
    })
  })

  it('sends no Idempotency-Key when none is given', async () => {
    const { entropost, sent } = client(json(200, sendAnswer))
    await entropost.emails.send({
      from: 'a@example.com',
      to: 'b@example.org',
      subject: 's',
      html: '<p>x</p>',
    })
    expect(headerOf(sent[0], 'Idempotency-Key')).toBeNull()
    expect(bodyOf(sent[0])).toStrictEqual({
      from: { email: 'a@example.com' },
      to: [{ email: 'b@example.org' }],
      subject: 's',
      html: '<p>x</p>',
    })
  })

  it('resolves a 202 with its warning instead of throwing', async () => {
    const accepted = {
      ...sendAnswer,
      status: 'uncertain',
      warning: 'the mail server did not confirm',
    }
    const { entropost } = client(json(202, accepted))
    const result = await entropost.emails.send({
      from: 'a@example.com',
      to: 'b@example.org',
      subject: 's',
      text: 't',
    })
    expect(result.status).toBe('uncertain')
    expect(result.warning).toBe('the mail server did not confirm')
  })

  it('rejects with EntropostError carrying status, code, message and Retry-After', async () => {
    const { entropost } = client(
      json(
        429,
        { error: { code: 'rate_limited', message: 'rate limit exceeded for this API key' } },
        { 'Retry-After': '30' },
      ),
    )
    const error: unknown = await entropost.emails
      .send({ from: 'a@example.com', to: 'b@example.org', subject: 's', text: 't' })
      .catch((err: unknown) => err)
    expect(error).toBeInstanceOf(EntropostError)
    expect(error).toMatchObject({
      name: 'EntropostError',
      status: 429,
      code: 'rate_limited',
      message: 'rate limit exceeded for this API key',
      retryAfter: 30,
    })
  })

  it('sends tags and schedules with an RFC 3339 scheduled_at', async () => {
    const scheduled = { id: sendAnswer.id, status: 'scheduled', subject: 's', created_at: 'x' }
    const { entropost, sent } = client(json(200, scheduled), json(200, scheduled))
    const result = await entropost.emails.send({
      from: 'a@example.com',
      to: 'b@example.org',
      subject: 's',
      text: 't',
      tags: [{ name: 'category', value: 'receipt' }],
      scheduledAt: new Date(Date.UTC(2026, 10, 26, 9)),
    })
    await entropost.emails.send({
      from: 'a@example.com',
      to: 'b@example.org',
      subject: 's',
      text: 't',
      scheduledAt: '2026-11-26T10:00:00+01:00',
    })
    expect(result.status).toBe('scheduled')
    expect(bodyOf(sent[0])).toMatchObject({
      tags: [{ name: 'category', value: 'receipt' }],
      scheduled_at: '2026-11-26T09:00:00.000Z',
    })
    expect(bodyOf(sent[1])).toMatchObject({ scheduled_at: '2026-11-26T10:00:00+01:00' })
  })

  it('keeps an unknown code and leaves retryAfter unset without the header', async () => {
    const { entropost } = client(json(400, { error: { code: 'something_new', message: 'nope' } }))
    await expect(
      entropost.emails.send({
        from: 'a@example.com',
        to: 'b@example.org',
        subject: 's',
        text: 't',
      }),
    ).rejects.toMatchObject({
      status: 400,
      code: 'something_new',
      message: 'nope',
      retryAfter: undefined,
    })
  })

  it('reads an error answer that is not the JSON envelope', async () => {
    const { entropost } = client(
      new Response('bad gateway', { status: 502, statusText: 'Bad Gateway' }),
    )
    await expect(entropost.emails.get('x')).rejects.toMatchObject({
      status: 502,
      code: 'unknown_error',
      message: 'bad gateway',
    })
  })
})

describe('emails.send with react', () => {
  const element = createElement('p', null, 'Hello ', createElement('strong', null, 'Ada'))

  afterEach(() => {
    vi.doUnmock('@react-email/render')
  })

  it('renders the element to html and text', async () => {
    const { entropost, sent } = client(json(200, sendAnswer))
    await entropost.emails.send({
      from: 'a@example.com',
      to: 'b@example.org',
      subject: 's',
      react: element,
    })
    const body = bodyOf(sent[0])
    expect(body).toMatchObject({
      html: expect.stringContaining('<p>Hello <strong>Ada</strong></p>'),
    })
    expect(body).toMatchObject({ text: expect.stringMatching(/Hello\s+Ada/) })
  })

  it('keeps a given text', async () => {
    const { entropost, sent } = client(json(200, sendAnswer))
    await entropost.emails.send({
      from: 'a@example.com',
      to: 'b@example.org',
      subject: 's',
      text: 'plain',
      react: element,
    })
    expect(bodyOf(sent[0])).toMatchObject({ text: 'plain' })
  })

  it('refuses react together with html before sending', async () => {
    const { entropost, sent } = client()
    await expect(
      entropost.emails.send({
        from: 'a@example.com',
        to: 'b@example.org',
        subject: 's',
        html: '<p>x</p>',
        react: element,
      }),
    ).rejects.toThrow(TypeError)
    expect(sent).toHaveLength(0)
  })

  it('says to install @react-email/render when it cannot be loaded', async () => {
    vi.doMock('@react-email/render', () => {
      throw new Error('Cannot find package')
    })
    const { entropost, sent } = client()
    await expect(
      entropost.emails.send({
        from: 'a@example.com',
        to: 'b@example.org',
        subject: 's',
        react: element,
      }),
    ).rejects.toThrow(/npm install @react-email\/render/)
    expect(sent).toHaveLength(0)
  })
})

describe('emails.batch', () => {
  it('posts every email and answers each on its own', async () => {
    const answer = {
      data: [
        { index: 0, ...sendAnswer },
        { index: 1, error: { code: 'invalid_request', message: 'the mail server refused it' } },
      ],
    }
    const { entropost, sent } = client(json(200, answer))
    const result = await entropost.emails.batch(
      [
        {
          from: 'a@example.com',
          to: 'b@example.org',
          subject: 'one',
          text: 't',
          tags: [{ name: 'n', value: 'v' }],
        },
        { from: 'a@example.com', to: 'c@example.org', subject: 'two', html: '<p>x</p>' },
      ],
      { idempotencyKey: 'import-77' },
    )
    expect(sent[0]?.url).toBe(`${BASE}/v1/transactional/send/batch`)
    expect(sent[0]?.init.method).toBe('POST')
    expect(headerOf(sent[0], 'Idempotency-Key')).toBe('import-77')
    expect(bodyOf(sent[0])).toStrictEqual([
      {
        from: { email: 'a@example.com' },
        to: [{ email: 'b@example.org' }],
        subject: 'one',
        text: 't',
        tags: [{ name: 'n', value: 'v' }],
      },
      {
        from: { email: 'a@example.com' },
        to: [{ email: 'c@example.org' }],
        subject: 'two',
        html: '<p>x</p>',
      },
    ])
    const outcomes = result.data.map((item) =>
      item.error ? `${item.index} ${item.error.code}` : `${item.index} ${item.id} ${item.status}`,
    )
    expect(outcomes).toEqual([`0 ${sendAnswer.id} sent`, '1 invalid_request'])
  })

  it('rejects a batch over budget with Retry-After', async () => {
    const { entropost } = client(
      json(
        429,
        { error: { code: 'rate_limited', message: 'daily limit' } },
        { 'Retry-After': '120' },
      ),
    )
    await expect(
      entropost.emails.batch([
        { from: 'a@example.com', to: 'b@example.org', subject: 's', text: 't' },
      ]),
    ).rejects.toMatchObject({ status: 429, code: 'rate_limited', retryAfter: 120 })
  })
})

describe('emails.cancel', () => {
  it('posts to the send and returns it canceled', async () => {
    const canceled = { id: 'a/b', status: 'canceled', tags: [] }
    const { entropost, sent } = client(json(200, canceled))
    await expect(entropost.emails.cancel('a/b')).resolves.toEqual(canceled)
    expect(sent[0]?.url).toBe(`${BASE}/v1/transactional/sends/a%2Fb/cancel`)
    expect(sent[0]?.init.method).toBe('POST')
    expect(sent[0]?.init.body).toBeUndefined()
  })

  it('surfaces a send that is no longer scheduled as a conflict', async () => {
    const { entropost } = client(
      json(409, {
        error: { code: 'conflict', message: 'only a send that is still scheduled can be canceled' },
      }),
    )
    await expect(entropost.emails.cancel('x')).rejects.toMatchObject({
      status: 409,
      code: 'conflict',
    })
  })
})

describe('emails.get', () => {
  it('reads one send by id', async () => {
    const detail = { ...sendAnswer, events: [], deliveries: [] }
    const { entropost, sent } = client(json(200, detail))
    await expect(entropost.emails.get('a/b')).resolves.toEqual(detail)
    expect(sent[0]?.url).toBe(`${BASE}/v1/transactional/sends/a%2Fb`)
    expect(sent[0]?.init.method).toBe('GET')
    expect(sent[0]?.init.body).toBeUndefined()
  })

  it('surfaces a sending-only key as forbidden', async () => {
    const { entropost } = client(
      json(403, { error: { code: 'forbidden', message: 'sending-only key' } }),
    )
    await expect(entropost.emails.get('x')).rejects.toMatchObject({
      status: 403,
      code: 'forbidden',
    })
  })
})

describe('emails.list', () => {
  it('maps the filters onto the query string', async () => {
    const { entropost, sent } = client(json(200, { sends: [] }), json(200, { sends: [] }))
    await entropost.emails.list({
      lastEvent: 'email.bounced',
      keyId: 'k1',
      tag: { name: 'category', value: 'receipt' },
      q: 'ada',
      limit: 10,
      cursor: 'c1',
    })
    await entropost.emails.list()
    expect(sent[0]?.url).toBe(
      `${BASE}/v1/transactional/sends?last_event=email.bounced&key_id=k1&tag=category%3Areceipt&q=ada&limit=10&cursor=c1`,
    )
    expect(sent[1]?.url).toBe(`${BASE}/v1/transactional/sends`)
  })
})

describe('emails.iterate', () => {
  it('follows next_cursor until a page has none', async () => {
    const { entropost, sent } = client(
      json(200, { sends: [{ id: '1' }, { id: '2' }], next_cursor: 'c2' }),
      json(200, { sends: [{ id: '3' }], next_cursor: 'c3' }),
      json(200, { sends: [] }),
    )
    const ids: string[] = []
    for await (const send of entropost.emails.iterate({ q: 'x', limit: 2 })) ids.push(send.id)
    expect(ids).toEqual(['1', '2', '3'])
    expect(sent.map((request) => request.url)).toEqual([
      `${BASE}/v1/transactional/sends?q=x&limit=2`,
      `${BASE}/v1/transactional/sends?q=x&limit=2&cursor=c2`,
      `${BASE}/v1/transactional/sends?q=x&limit=2&cursor=c3`,
    ])
  })
})

describe(Entropost, () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('calls the global fetch, unbound, at the default address', async () => {
    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      // A function (not an arrow) so `this` is observable: the client must not call it as a method.
      // oxlint-disable-next-line typescript/require-await -- the stub records and answers at once; promise-function-async rules out the non-async form
      async function (this: unknown, input: string) {
        calls.push(`${String(this === undefined || this === globalThis)} ${input}`)
        return json(200, { sends: [] })
      },
    )
    await new Entropost(KEY).emails.list()
    expect(calls).toEqual(['true https://api.entropost.com/v1/transactional/sends'])
  })

  it('refuses an empty API key', () => {
    expect(() => new Entropost(' ')).toThrow(TypeError)
  })
})

describe(toAddress, () => {
  it.each([
    ['a@example.org', { email: 'a@example.org' }],
    ['  a@example.org ', { email: 'a@example.org' }],
    ['Ada <a@example.org>', { email: 'a@example.org', name: 'Ada' }],
    ['"Lovelace, Ada" <a@example.org>', { email: 'a@example.org', name: 'Lovelace, Ada' }],
    ['<a@example.org>', { email: 'a@example.org' }],
  ])('reads %j', (input, expected) => {
    expect(toAddress(input)).toStrictEqual(expected)
  })

  it('drops an empty name of an object address', () => {
    expect(toAddress({ email: 'a@example.org', name: '' })).toStrictEqual({
      email: 'a@example.org',
    })
  })
})
