// The receiving side of web push, for the tests: what a browser does to
// decrypt a push (RFC 8291) and what a push service does to check its VAPID
// header (RFC 8292). Written from the RFCs, apart from the package's code, so
// a mistake there cannot hide in both.
import {
  createDecipheriv,
  createECDH,
  createPublicKey,
  createVerify,
  hkdfSync,
  type ECDH,
} from 'node:crypto'
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

/** A browser's push keys: its P-256 pair and its 16-byte auth secret. */
export type BrowserKeys = { ecdh: ECDH; auth: Buffer; p256dh: string; authText: string }

/** A new browser: what `PushSubscription.getKey()` gives, as stored (URL-safe base64). */
export function newBrowser(): BrowserKeys {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const auth = Buffer.from(Array.from({ length: 16 }, () => Math.floor(Math.random() * 256)))
  return {
    ecdh,
    auth,
    p256dh: ecdh.getPublicKey().toString('base64url'),
    authText: auth.toString('base64url'),
  }
}

/**
 * The plaintext of an `aes128gcm` push (RFC 8291 section 3 and RFC 8188),
 * with its padding delimiter, or throws when it does not decrypt. Also
 * hands back the header's record size and key length.
 */
export function decryptPush(
  body: Buffer,
  receiver: ECDH,
  auth: Buffer
): { plaintext: Buffer; recordSize: number; keyLength: number } {
  const salt = body.subarray(0, 16)
  const recordSize = body.readUInt32BE(16)
  const keyLength = body[20]
  const senderKey = body.subarray(21, 21 + keyLength)
  const record = body.subarray(21 + keyLength)
  const shared = receiver.computeSecret(senderKey)
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), receiver.getPublicKey(), senderKey])
  const ikm = Buffer.from(hkdfSync('sha256', shared, auth, info, 32))
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12))
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce)
  decipher.setAuthTag(record.subarray(record.length - 16))
  const plaintext = Buffer.concat([
    decipher.update(record.subarray(0, record.length - 16)),
    decipher.final(),
  ])
  return { plaintext, recordSize, keyLength }
}

/** The JSON a push carries, without its padding delimiter (`0x02`). */
export function pushJson(body: Buffer, browser: BrowserKeys): any {
  const { plaintext } = decryptPush(body, browser.ecdh, browser.auth)
  if (plaintext[plaintext.length - 1] !== 2) throw new Error('no padding delimiter')
  return JSON.parse(plaintext.subarray(0, -1).toString('utf8'))
}

/**
 * The claims of a VAPID `Authorization` header (`vapid t=<jwt>, k=<key>`),
 * after checking its ES256 signature (IEEE P1363, 64 bytes) with the
 * public key it names, which must be `publicKey`. Throws otherwise.
 */
export function verifiedVapid(header: string | undefined, publicKey: string) {
  const match = /^vapid t=([^,\s]+), k=([A-Za-z0-9_-]+)$/.exec(header ?? '')
  if (!match) throw new Error(`not a VAPID header: ${header}`)
  const [, token, key] = match
  if (key !== publicKey) throw new Error('the header names another public key')
  const [head, claims, signature] = token.split('.')
  const point = Buffer.from(key, 'base64url')
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: point.subarray(1, 33).toString('base64url'),
    y: point.subarray(33, 65).toString('base64url'),
  }
  const raw = Buffer.from(signature, 'base64url')
  const ok = createVerify('SHA256')
    .update(`${head}.${claims}`)
    .verify({ key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, raw)
  if (!ok) throw new Error('the VAPID signature does not verify')
  return {
    header: JSON.parse(Buffer.from(head, 'base64url').toString('utf8')),
    claims: JSON.parse(Buffer.from(claims, 'base64url').toString('utf8')),
    signatureLength: raw.length,
  }
}

/** One request the fake push service received. */
export type Received = {
  method: string
  path: string
  headers: IncomingHttpHeaders
  body: Buffer
}

/**
 * A push service on 127.0.0.1 and a random port. `answer` picks the
 * status (and body) per request path, possibly later; it may also hang,
 * for a timeout.
 */
type Answer =
  | {
      status: number
      body?: string
      headers?: Record<string, string>
      /** Writes the body itself (a huge one, one that never ends). */
      stream?: (res: ServerResponse) => void
    }
  | 'hang'

export async function fakePushService(
  answer: (path: string) => Answer | Promise<Answer> = () => ({ status: 201 })
): Promise<{
  url: string
  received: Received[]
  peak: { now: number; max: number }
  close(): Promise<void>
  server: Server
}> {
  const received: Received[] = []
  /** How many requests were open at once, at most. */
  const peak = { now: 0, max: 0 }
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    peak.now++
    peak.max = Math.max(peak.max, peak.now)
    res.on('close', () => peak.now--)
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      received.push({
        method: req.method ?? '',
        path: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks),
      })
      void Promise.resolve(answer(req.url ?? '')).then((reply) => {
        if (reply === 'hang') return
        res.writeHead(reply.status, { 'content-type': 'text/plain', ...reply.headers })
        if (reply.stream) reply.stream(res)
        else res.end(reply.body ?? '')
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    received,
    peak,
    server,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
