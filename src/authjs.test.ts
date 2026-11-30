/// <reference types="vitest/globals" />
import EntropostDefault, { Entropost } from './authjs.js'

const BASE = 'https://api.example.test'

function provider(answer: Response) {
  const sent: Array<{ url: string; init: RequestInit }> = []
  // oxlint-disable-next-line typescript/require-await -- the stub records and answers at once; promise-function-async rules out the non-async form
  const fetcher: typeof fetch = async (input, init = {}) => {
    sent.push({ url: input instanceof Request ? input.url : String(input), init })
    return answer
  }
  // oxlint-disable-next-line new-cap -- Auth.js providers are factories named like the service (Resend(), Google())
  const config = Entropost({
    apiKey: 'eptx_test',
    from: 'Example <login@example.com>',
    baseUrl: BASE,
    fetch: fetcher,
  })
  const url = 'https://app.example.com/api/auth/callback/entropost?token=a&email=b%40example.org'
  const verify = async () =>
    config.sendVerificationRequest({
      identifier: 'b@example.org',
      url,
      expires: new Date(),
      provider: config,
      token: 'a',
      theme: {},
      request: new Request(url),
    })
  return { config, sent, url, verify }
}

describe(Entropost, () => {
  it('is an Auth.js email provider', () => {
    const { config } = provider(Response.json({}))
    expect(config).toMatchObject({
      id: 'entropost',
      type: 'email',
      name: 'Entropost',
      from: 'Example <login@example.com>',
    })
    expect(EntropostDefault).toBe(Entropost)
  })

  it('sends the sign-in link as text and html', async () => {
    const { sent, url, verify } = provider(
      Response.json({ id: '1', status: 'sent', subject: 's', created_at: 'x' }),
    )
    await verify()
    expect(sent[0]?.url).toBe(`${BASE}/v1/transactional/send`)
    const body = sent[0]?.init.body
    expect(typeof body === 'string' ? JSON.parse(body) : body).toMatchObject({
      from: { email: 'login@example.com', name: 'Example' },
      to: [{ email: 'b@example.org' }],
      subject: 'Sign in to app.example.com',
      text: expect.stringContaining(url),
      html: expect.stringContaining(`href="${url.replaceAll('&', '&amp;')}"`),
    })
  })

  it('rejects when the API refuses the send', async () => {
    const { verify } = provider(
      Response.json({ error: { code: 'forbidden', message: 'key revoked' } }, { status: 403 }),
    )
    await expect(verify()).rejects.toMatchObject({ status: 403, code: 'forbidden' })
  })
})
