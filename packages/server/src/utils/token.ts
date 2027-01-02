import crypto from 'crypto'

// Generate a random secret on server startup
const SECRET = crypto.randomBytes(32).toString('hex')

/**
 * Generates a short invite token
 * Format: Base64(expires:signature). Sign the unique room instance so
 * reusing a room number does not revive its previous invitations.
 */
export const generateToken = (instanceId: string, minutes: number): string => {
  const expires = (Date.now() + minutes * 60_000).toString()
  const data = `${instanceId}:${expires}`
  const signature = crypto
    .createHmac('sha256', SECRET)
    .update(data)
    .digest('base64')
    .substring(0, 10) // Short signature

  // Combine and encode
  const payload = `${expires}:${signature}`
  return Buffer.from(payload).toString('base64')
}

/**
 * Verifies the invite token
 */
export const verifyToken = (token: string, instanceId: string): boolean => {
  try {
    const decoded = Buffer.from(token, 'base64').toString('utf-8')
    const [expiresStr, signature] = decoded.split(':')
    if (!expiresStr || !signature) return false
    const expires = parseInt(expiresStr, 10)

    if (isNaN(expires)) return false

    // 1. Check validity period
    if (Date.now() >= expires) {
      return false
    }

    // 2. Verify signature
    const data = `${instanceId}:${expiresStr}`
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
