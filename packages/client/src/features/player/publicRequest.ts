import { decodeFailure, nativeMediaHost } from '@local-party/shared/videoLinks'

const options = {
  targetAddressSpace: 'public',
  credentials: 'omit',
  redirect: 'error',
  referrerPolicy: 'no-referrer',
} as const

export function supportsPublicDestination(url: URL) {
  const request = new Request(url, options)
  return (
    'targetAddressSpace' in request && request.targetAddressSpace === 'public'
  )
}

// Unknown origins need a browser-enforced check on the resolved peer, even
// for range reads and cached DNS. A syntactically public hostname is insufficient.
export function publicRequestOptions(url: URL) {
  if (nativeMediaHost(url.hostname)) return {}
  if (url.origin === location.origin) throw new Error(decodeFailure)
  if (!supportsPublicDestination(url)) throw new Error(decodeFailure)
  return options
}
