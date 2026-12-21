import {
  probeFailures,
  type ProbeFailure,
} from '@local-party/shared/videoLinks'

export type MediaFailure = ProbeFailure | 'removed' | 'unverified'
export class MediaError extends Error {
  constructor(readonly reason: MediaFailure) {
    super(
      reason === 'removed' || reason === 'unverified'
        ? reason
        : probeFailures[reason],
    )
  }
}

export function responseFailure(status: number) {
  if (status === 401 || status === 403) return 'denied'
  if (status === 404 || status === 410) return 'missing'
  return 'load'
}

const anonymous = {
  credentials: 'omit',
  redirect: 'error',
  referrerPolicy: 'no-referrer',
} as const

// These providers control DNS for the object endpoint. A custom domain,
// including an alias pointing at the same bucket, still needs a peer check.
function managedOrigin(host: string) {
  return (
    /^(?:[a-z0-9-]+\.oss-[a-z0-9-]+\.aliyuncs\.com|[a-z0-9-]+\.cos\.[a-z0-9-]+\.myqcloud\.com)$/.test(
      host,
    ) ||
    /^[a-z0-9-]+\.(?:github\.io|cloudfront\.net|b-cdn\.net|r2\.dev)$/.test(
      host,
    ) ||
    [
      'media.w3.org',
      'test-streams.mux.dev',
      'devstreaming-cdn.apple.com',
      'storage.googleapis.com',
    ].includes(host)
  )
}

export function publicRequestOptions(url: URL) {
  if (url.origin === location.origin) throw new MediaError('capability')
  if (managedOrigin(url.hostname))
    return { ...anonymous, targetAddressSpace: undefined }
  const options = { ...anonymous, targetAddressSpace: 'public' } as const
  const request = new Request(url, options)
  if (!(
    'targetAddressSpace' in request && request.targetAddressSpace === 'public'
  ))
    throw new MediaError('capability')
  return options
}
