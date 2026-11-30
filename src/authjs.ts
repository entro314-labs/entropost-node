import type { EmailConfig } from '@auth/core/providers/email'

import { Entropost as Client } from './client.js'
import type { EntropostOptions } from './client.js'

/** Options of the {@link Entropost} Auth.js provider. */
export interface EntropostProviderOptions extends EntropostOptions {
  /** A transactional API key (`eptx_…`) from the dashboard. */
  apiKey: string
  /** The sign-in email's sender, an address on the key's domain. */
  from: string
}

/**
 * An Auth.js (`@auth/core`, NextAuth v5) email provider that sends the sign-in link through
 * Entropost: a plain email with the link, as text and as simple HTML.
 *
 * @example
 *   import NextAuth from 'next-auth'
 *   import Entropost from '@entro314labs/entropost/authjs'
 *
 *   export const { handlers, auth } = NextAuth({
 *     adapter, // email sign-in needs a database adapter
 *     providers: [
 *       Entropost({ apiKey: process.env.ENTROPOST_API_KEY!, from: 'Example <login@example.com>' }),
 *     ],
 *   })
 */
export function Entropost(options: EntropostProviderOptions): EmailConfig {
  const { apiKey, from, ...clientOptions } = options
  const client = new Client(apiKey, clientOptions)
  return {
    id: 'entropost',
    type: 'email',
    name: 'Entropost',
    from,
    apiKey,
    maxAge: 24 * 60 * 60,
    async sendVerificationRequest({ identifier, url }) {
      const { host } = new URL(url)
      await client.emails.send({
        from,
        to: { email: identifier },
        subject: `Sign in to ${host}`,
        text: `Sign in to ${host}\n${url}\n\nIf you did not request this email, you can ignore it.\n`,
        html: signInHtml(url, host),
      })
    },
  }
}

export default Entropost

function signInHtml(url: string, host: string): string {
  const link = escapeHtml(url)
  const site = escapeHtml(host)
  return `<!doctype html>
<html>
  <body style="font-family: Helvetica, Arial, sans-serif; color: #222; padding: 24px">
    <p style="font-size: 18px">Sign in to <strong>${site}</strong></p>
    <p><a href="${link}" style="display: inline-block; padding: 10px 18px; background: #222; color: #fff; text-decoration: none; border-radius: 6px">Sign in</a></p>
    <p style="font-size: 13px; color: #666">If the button does not work, open this link:<br>${link}</p>
    <p style="font-size: 13px; color: #666">If you did not request this email, you can ignore it.</p>
  </body>
</html>
`
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}
