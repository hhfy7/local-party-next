import crypto from 'crypto'
import { INVITE_VALIDITY_MS } from '@local-party/shared'

// Generate a random secret on server startup
const SECRET = crypto.randomBytes(32).toString('hex')

/**
 * Generates a short invite token
 * Format: Base64(timestamp:signature). Sign the unique room instance so
 * reusing a room number does not revive its previous invitations.
 */
export const generateToken = (instanceId: string): string => {
  const timestamp = Date.now().toString()
  const data = `${instanceId}:${timestamp}`
  const signature = crypto
    .createHmac('sha256', SECRET)
    .update(data)
    .digest('base64')
    .substring(0, 10) // Short signature

  // Combine and encode
  const payload = `${timestamp}:${signature}`
  return Buffer.from(payload).toString('base64')
}

/**
 * Verifies the invite token
 */
export const verifyToken = (token: string, instanceId: string): boolean => {
  try {
    const decoded = Buffer.from(token, 'base64').toString('utf-8')
    const [timestampStr, signature] = decoded.split(':')
    if (!timestampStr || !signature) return false
    const timestamp = parseInt(timestampStr, 10)

    if (isNaN(timestamp)) return false

    // 1. Check validity period
    if (Date.now() - timestamp >= INVITE_VALIDITY_MS) {
      return false
    }

    // 2. Verify signature
    const data = `${instanceId}:${timestampStr}`
    const expectedSignature = crypto
      .createHmac('sha256', SECRET)
      .update(data)
      .digest('base64')
      .substring(0, 10)

    return signature === expectedSignature
  } catch {
    return false
  }
}
