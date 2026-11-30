// btoa/atob work on "binary strings" (one char per byte) and exist on every target runtime; Buffer
// and Uint8Array.prototype.toBase64 do not.

const CHUNK = 0x80_00

/** Encodes bytes as standard base64. */
export function encodeBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCodePoint(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

/** Decodes standard base64, or returns `undefined` when `value` is not base64. */
export function decodeBase64(value: string): Uint8Array<ArrayBuffer> | undefined {
  let binary: string
  try {
    binary = atob(value)
  } catch {
    return undefined
  }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.codePointAt(i) ?? 0
  return bytes
}
