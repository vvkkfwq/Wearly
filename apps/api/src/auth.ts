import { createHash, createHmac, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Express, Request, Response } from 'express'
import { transaction } from './db.ts'

export const SESSION_COOKIE_NAME = 'wearly_session'
export const SESSION_TTL_SECONDS = 180 * 24 * 60 * 60 // 180 天
const SESSION_RENEW_AFTER_SECONDS = 30 * 24 * 60 * 60 // 超过 30 天自动滑动续期
export const MIN_PASSCODE_LENGTH = 4
export const MAX_PASSCODE_LENGTH = 128

const RATE_WINDOW_MS = 15 * 60 * 1000
const MAX_IP_FAILURES = 5
const GLOBAL_SLOWDOWN_THRESHOLD = 20
const GLOBAL_VERIFY_INTERVAL_MS = 1000
const MAX_PENDING_LOGINS = 8
const MAX_TRACKED_IPS = 2048

const SCRYPT_N = 16384
const SCRYPT_R = 8
const SCRYPT_P = 1
const SCRYPT_KEYLEN = 32

const DISALLOWED_PRODUCTION_PASSCODES = new Set(['change-me', 'changeme', 'password', 'wearly'])

export type AuthConfig =
  | { kind: 'plain'; passcode: string }
  | { kind: 'scrypt'; salt: Buffer; hash: Buffer; raw: string }

interface FailureBucket {
  count: number
  resetAt: number
}

export function hashPasscode(passcode: string): string {
  const salt = randomBytes(16)
  const hash = scryptSync(passcode, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P })
  // 使用冒号分隔，避免包含 `$` 导致 Docker Compose .env 变量插值出错。
  return `scrypt:${salt.toString('hex')}:${hash.toString('hex')}`
}

export function parseAuthConfig(
  passcodeEnv: string | undefined,
  hashEnv: string | undefined,
  options: { production?: boolean } = {},
): AuthConfig | null {
  const passcode = passcodeEnv?.trim() ?? ''
  const hashRaw = hashEnv?.trim() ?? ''
  if (passcode && hashRaw) {
    throw new Error('Set only one of WEARLY_PASSCODE or WEARLY_PASSCODE_HASH, not both')
  }

  if (hashRaw) {
    const match = /^scrypt([:$])([0-9a-f]{32})\1([0-9a-f]{64})$/i.exec(hashRaw)
    if (!match) {
      throw new Error('WEARLY_PASSCODE_HASH must be in scrypt:<32-hex-salt>:<64-hex-hash> format')
    }
    return {
      kind: 'scrypt',
      salt: Buffer.from(match[2], 'hex'),
      hash: Buffer.from(match[3], 'hex'),
      raw: hashRaw,
    }
  }

  if (!passcode) return null
  if ([...passcode].length < MIN_PASSCODE_LENGTH || [...passcode].length > MAX_PASSCODE_LENGTH) {
    throw new Error(`WEARLY_PASSCODE must be between ${MIN_PASSCODE_LENGTH} and ${MAX_PASSCODE_LENGTH} characters`)
  }
  if (options.production && DISALLOWED_PRODUCTION_PASSCODES.has(passcode.toLowerCase())) {
    throw new Error('WEARLY_PASSCODE cannot use a public placeholder value in production')
  }
  return { kind: 'plain', passcode }
}

function scryptAsync(passcode: string, salt: Buffer, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(passcode, salt, keylen, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }, (error, derived) => {
      if (error) reject(error)
      else resolve(derived)
    })
  })
}

async function verifyPasscode(config: AuthConfig, candidate: string): Promise<boolean> {
  if (config.kind === 'scrypt') {
    const derived = await scryptAsync(candidate, config.salt, config.hash.length)
    return timingSafeEqual(derived, config.hash)
  }
  const expectedDigest = createHash('sha256').update(config.passcode).digest()
  const actualDigest = createHash('sha256').update(candidate).digest()
  return timingSafeEqual(expectedDigest, actualDigest)
}

function loadOrCreateSessionSecret(db: DatabaseSync): string {
  return transaction(db, () => {
    const existing = db.prepare("SELECT value FROM app_metadata WHERE key = 'session_secret'").get()?.value
    if (typeof existing === 'string' && existing.length >= 64) return existing
    const generated = randomBytes(32).toString('hex')
    db.prepare("INSERT OR REPLACE INTO app_metadata (key, value) VALUES ('session_secret', ?)").run(generated)
    return generated
  })
}

function passcodeFingerprint(secret: string, config: AuthConfig): string {
  const material = config.kind === 'scrypt' ? config.raw : `plain:${config.passcode}`
  return createHmac('sha256', secret).update(material).digest('base64url').slice(0, 16)
}

function signToken(secret: string, payload: { exp: number; fp: string }): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const sig = createHmac('sha256', secret).update(encoded).digest('base64url')
  return `${encoded}.${sig}`
}

function verifyToken(secret: string, token: string, expectedFp: string, nowSeconds: number): { exp: number } | null {
  const dot = token.indexOf('.')
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null
  const encoded = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  const expectedSig = createHmac('sha256', secret).update(encoded).digest('base64url')
  const sigBuf = Buffer.from(sig)
  const expectedBuf = Buffer.from(expectedSig)
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) return null

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as { exp?: unknown; fp?: unknown }
    if (typeof parsed.exp !== 'number' || typeof parsed.fp !== 'string') return null
    if (parsed.fp !== expectedFp || parsed.exp <= nowSeconds) return null
    return { exp: parsed.exp }
  } catch {
    return null
  }
}

function readCookie(req: Request, name: string): string | null {
  const header = req.get('Cookie')
  if (!header) return null
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const key = part.slice(0, eq).trim()
    if (key === name) return part.slice(eq + 1).trim()
  }
  return null
}

function setSessionCookie(res: Response, token: string, secure: boolean) {
  const attrs = [
    `${SESSION_COOKIE_NAME}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ]
  if (secure) attrs.push('Secure')
  res.append('Set-Cookie', attrs.join('; '))
}

function clearSessionCookie(res: Response, secure: boolean) {
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ]
  if (secure) attrs.push('Secure')
  res.append('Set-Cookie', attrs.join('; '))
}

function clientIp(req: Request, behindProxy: boolean): string {
  if (behindProxy) {
    const xff = req.get('X-Forwarded-For')
    if (xff) {
      const hops = xff.split(',').map((part) => part.trim()).filter(Boolean)
      const last = hops.at(-1)
      if (last) return last
    }
  }
  return req.socket.remoteAddress ?? 'unknown'
}

export interface AuthRuntimeOptions {
  now?: () => number
  globalVerifyIntervalMs?: number
  maxPendingLogins?: number
}

export function registerAuth(
  app: Express,
  db: DatabaseSync,
  config: AuthConfig | null,
  secureCookies: boolean,
  options: AuthRuntimeOptions = {},
) {
  const getNow = options.now ?? (() => Date.now())
  const verifyIntervalMs = options.globalVerifyIntervalMs ?? GLOBAL_VERIFY_INTERVAL_MS
  const maxPendingLogins = options.maxPendingLogins ?? MAX_PENDING_LOGINS
  const secret = config ? loadOrCreateSessionSecret(db) : ''
  const fp = config ? passcodeFingerprint(secret, config) : ''

  const ipFailures = new Map<string, FailureBucket>()
  let globalBucket: FailureBucket = { count: 0, resetAt: 0 }
  let pendingLogins = 0
  let verifyTail: Promise<void> = Promise.resolve()
  let lastPacedVerifyAt = 0

  function pruneExpired(now: number) {
    if (globalBucket.resetAt <= now) globalBucket = { count: 0, resetAt: now + RATE_WINDOW_MS }
    if (ipFailures.size > MAX_TRACKED_IPS) {
      for (const [key, bucket] of ipFailures) {
        if (bucket.resetAt <= now) ipFailures.delete(key)
      }
    }
  }

  function checkIpRateLimit(ip: string, now: number): number | null {
    pruneExpired(now)
    const entry = ipFailures.get(ip)
    if (entry && entry.resetAt > now && entry.count >= MAX_IP_FAILURES) {
      return Math.max(1, Math.ceil((entry.resetAt - now) / 1000))
    }
    return null
  }

  function recordFailure(ip: string, now: number): {
    remainingAttempts: number
    retryAfterSeconds: number
  } {
    pruneExpired(now)
    const existing = ipFailures.get(ip)
    const bucket = existing && existing.resetAt > now
      ? existing
      : { count: 0, resetAt: now + RATE_WINDOW_MS }
    bucket.count += 1
    ipFailures.set(ip, bucket)
    globalBucket.count += 1
    return {
      remainingAttempts: Math.max(0, MAX_IP_FAILURES - bucket.count),
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    }
  }

  // 所有口令校验串行通过单槽队列：
  // 1) 并发队列超限时直接拒绝多余请求，避免内存与 CPU 耗尽；
  // 2) 全局错试达阈值后，校验本身按固定节拍执行（默认 <= 1 次/秒），既硬限制校验频率，又保证合法用户仍能登录。
  function runSerializedVerification<T>(task: () => Promise<T>): Promise<T> {
    const previous = verifyTail
    let release!: () => void
    verifyTail = new Promise<void>((resolve) => { release = resolve })
    return (async () => {
      await previous
      try {
        pruneExpired(getNow())
        if (globalBucket.count >= GLOBAL_SLOWDOWN_THRESHOLD && verifyIntervalMs > 0) {
          const waitMs = lastPacedVerifyAt + verifyIntervalMs - Date.now()
          if (waitMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, waitMs))
          }
          lastPacedVerifyAt = Date.now()
        }
        return await task()
      } finally {
        release()
      }
    })()
  }

  function inspectSession(req: Request, res: Response): boolean {
    if (!config) return true
    const rawToken = readCookie(req, SESSION_COOKIE_NAME)
    if (!rawToken) return false
    const nowSeconds = Math.floor(getNow() / 1000)
    const verified = verifyToken(secret, rawToken, fp, nowSeconds)
    if (!verified) return false
    // 滑动续期：距离签发超过 30 天后静默续满 180 天，常用手机长期免登。
    if (verified.exp - nowSeconds < SESSION_TTL_SECONDS - SESSION_RENEW_AFTER_SECONDS) {
      setSessionCookie(res, signToken(secret, { exp: nowSeconds + SESSION_TTL_SECONDS, fp }), secureCookies)
    }
    return true
  }

  app.get('/api/auth/session', (req, res) => {
    res.json({
      required: Boolean(config),
      authenticated: inspectSession(req, res),
    })
  })

  app.post('/api/auth/login', async (req, res, next) => {
    if (!config) {
      return res.json({ required: false, authenticated: true })
    }
    const ip = clientIp(req, secureCookies)
    const initialRetryAfter = checkIpRateLimit(ip, getNow())
    if (initialRetryAfter !== null) {
      res.set('Retry-After', String(initialRetryAfter))
      return res.status(429).json({ error: 'too_many_attempts', retryAfterSeconds: initialRetryAfter })
    }

    const rawPasscode: unknown = req.body?.passcode
    const passcode = typeof rawPasscode === 'string' ? rawPasscode.trim() : ''
    if (passcode.length === 0 || [...passcode].length > MAX_PASSCODE_LENGTH) {
      return res.status(400).json({ error: 'passcode_required' })
    }

    if (pendingLogins >= maxPendingLogins) {
      const retryAfterSeconds = Math.max(1, Math.ceil((maxPendingLogins * verifyIntervalMs) / 1000))
      res.set('Retry-After', String(retryAfterSeconds))
      return res.status(429).json({ error: 'too_many_attempts', retryAfterSeconds })
    }

    pendingLogins += 1
    try {
      const outcome = await runSerializedVerification(async () => {
        const now = getNow()
        const queuedRetryAfter = checkIpRateLimit(ip, now)
        if (queuedRetryAfter !== null) {
          return { kind: 'locked' as const, retryAfterSeconds: queuedRetryAfter }
        }
        const matched = await verifyPasscode(config, passcode)
        if (!matched) {
          const failure = recordFailure(ip, now)
          return failure.remainingAttempts === 0
            ? { kind: 'locked' as const, retryAfterSeconds: failure.retryAfterSeconds }
            : { kind: 'invalid' as const, remainingAttempts: failure.remainingAttempts }
        }
        ipFailures.delete(ip)
        return { kind: 'ok' as const, now }
      })

      if (outcome.kind === 'locked') {
        res.set('Retry-After', String(outcome.retryAfterSeconds))
        return res.status(429).json({ error: 'too_many_attempts', retryAfterSeconds: outcome.retryAfterSeconds })
      }
      if (outcome.kind === 'invalid') {
        return res.status(401).json({ error: 'invalid_passcode', remainingAttempts: outcome.remainingAttempts })
      }

      const exp = Math.floor(outcome.now / 1000) + SESSION_TTL_SECONDS
      setSessionCookie(res, signToken(secret, { exp, fp }), secureCookies)
      res.json({ required: true, authenticated: true })
    } catch (error) {
      next(error)
    } finally {
      pendingLogins -= 1
    }
  })

  app.post('/api/auth/logout', (_req, res) => {
    clearSessionCookie(res, secureCookies)
    res.set('Clear-Site-Data', '"cache"')
    res.sendStatus(204)
  })

  app.use('/api', (req, res, next) => {
    if (!config) return next()
    if (req.path === '/auth/session' || req.path === '/auth/login' || req.path === '/auth/logout') {
      return next()
    }
    if (!inspectSession(req, res)) {
      return res.status(401).json({ error: 'unauthorized' })
    }
    next()
  })
}
