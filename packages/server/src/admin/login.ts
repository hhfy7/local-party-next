import { scrypt, timingSafeEqual } from 'node:crypto'
import { isIP, SocketAddress } from 'node:net'
import { promisify } from 'node:util'
import { log } from '../logger'

const derive = promisify(scrypt)
const windowMs = 5 * 60_000
const banMs = 15 * 60_000
const failureLimit = 5
const maxAddresses = 4096

function normalize(ip?: string) {
  if (!ip || !isIP(ip) || ip.includes('%')) return
  if (isIP(ip) === 4) return ip
  const address = new SocketAddress({ address: ip, family: 'ipv6' }).address
  return address.replace(/^::ffff:(?=\d+\.)/, '')
}

// Trust only the immediate peer. The edge must overwrite or append the client
// address. Never use the leftmost entry supplied by an untrusted client.
export function clientAddress(proxy?: string) {
  const trusted = normalize(proxy)
  if (proxy && !trusted) {
    log('admin.disabled', { code: 'invalid_trusted_proxy' })
    return
  }
  return (peer?: string, forwarded?: string) => {
    const address = normalize(peer)
    if (!trusted || address !== trusted) return address
    return normalize(forwarded?.split(',').at(-1)?.trim())
  }
}

type Attempts = { failures: number[]; until: number }
type Result = 'ok' | 'invalid' | { retryAfter: number }

export function createLogin(hash?: string) {
  const config = hash?.match(/^([0-9a-f]{32}):([0-9a-f]{128})$/)
  if (!config?.[1] || !config[2]) {
    if (hash) log('admin.disabled', { code: 'invalid_admin_hash' })
    return
  }
  const salt = Buffer.from(config[1], 'hex')
  const expected = Buffer.from(config[2], 'hex')
  const attempts = new Map<string, Attempts>()
  const pending = new Set<string>()
  let sweepAt = 0

  return async (ip: string, password: string): Promise<Result> => {
    const now = Date.now()
    if (now >= sweepAt) {
      for (const [key, entry] of attempts)
        if (entry.until <= now) attempts.delete(key)
      sweepAt = now + 30_000
    }
    const previous = attempts.get(ip)
    if (
      previous &&
      previous.until > now &&
      previous.failures.length >= failureLimit
    )
      return { retryAfter: Math.ceil((previous.until - now) / 1000) }
    // Serialize each IP and cap simultaneous memory-hard checks on the small server.
    if (
      pending.has(ip) ||
      pending.size >= 2 ||
      (!previous && attempts.size >= maxAddresses)
    )
      return { retryAfter: 1 }
    pending.add(ip)
    try {
      const key = await derive(password, salt, expected.length)
      if (timingSafeEqual(key as Buffer, expected)) {
        attempts.delete(ip)
        return 'ok'
      }
      const at = Date.now()
      const failures = previous?.failures.filter(t => t > at - windowMs) ?? []
      failures.push(at)
      const banned = failures.length >= failureLimit
      attempts.set(ip, { failures, until: at + (banned ? banMs : windowMs) })
      return banned ? { retryAfter: banMs / 1000 } : 'invalid'
    } finally {
      pending.delete(ip)
    }
  }
}
