import { isIP, SocketAddress } from 'node:net'

function normalize(ip?: string) {
  if (!ip || !isIP(ip) || ip.includes('%')) return
  if (isIP(ip) === 4) return ip
  const address = new SocketAddress({ address: ip, family: 'ipv6' }).address
  return address.replace(/^::ffff:(?=\d+\.)/, '')
}

// Trust only the immediate peer. The edge must overwrite or append the client
// address. Never use the leftmost entry supplied by an untrusted client.
export function clientAddress() {
  const proxy = process.env.LP_TRUSTED_PROXY
  const trusted = normalize(proxy)
  if (proxy && !trusted) return
  return (peer?: string, forwarded?: string) => {
    const address = normalize(peer)
    if (!trusted || address !== trusted) return address
    return normalize(forwarded?.split(',').at(-1)?.trim())
  }
}
