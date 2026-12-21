import {
  decodeFailure,
  nativeMediaHost,
  publicMediaUrl,
} from '@local-party/shared/videoLinks'
import type { FileProof } from './directContentId'
import { publicRequestOptions } from './publicRequest'

export function needsBrowserFile(url: string | undefined) {
  if (!url) return false
  const parsed = publicMediaUrl(url)
  return (
    !!parsed &&
    /\.(mp4|webm)$/i.test(parsed.pathname) &&
    !nativeMediaHost(parsed.hostname)
  )
}

let control: Promise<void> | undefined
async function controlMediaRequests() {
  const workers = navigator.serviceWorker
  if (!workers) throw new Error(decodeFailure)
  const script = new URL(
    import.meta.env.BASE_URL + 'public-media-worker.js',
    location.origin,
  )
  await workers.register(script)
  if (workers.controller?.scriptURL === script.href) return
  await new Promise<void>((resolve, reject) => {
    const check = () => {
      if (workers.controller?.scriptURL === script.href) finish()
    }
    const finish = (failure?: Error) => {
      clearTimeout(timer)
      workers.removeEventListener('controllerchange', check)
      if (failure) reject(failure)
      else resolve()
    }
    const timer = setTimeout(() => finish(new Error(decodeFailure)), 5000)
    workers.addEventListener('controllerchange', check)
    check()
  })
}

// Bind a local ticket only after the worker controls this page. No original
// media URL or video bytes ever travel to the application's HTTP server.
function objectUrl(blob: Blob, signal: AbortSignal) {
  signal.throwIfAborted()
  const src = URL.createObjectURL(blob)
  signal.addEventListener('abort', () => URL.revokeObjectURL(src), {
    once: true,
  })
  return src
}

export async function browserMediaFile(
  url: string,
  signal: AbortSignal,
  proof?: FileProof,
) {
  if (proof === 'immutable') return url
  if (proof && 'bytes' in proof) return objectUrl(proof.bytes, signal)

  publicRequestOptions(new URL(url))
  control ??= controlMediaRequests().catch(error => {
    control = undefined
    throw error
  })
  await control
  signal.throwIfAborted()
  const blob = objectUrl(
    new Blob([
      JSON.stringify({
        url,
        etag: proof && 'etag' in proof ? proof.etag : undefined,
      }),
    ]),
    signal,
  )
  return (
    import.meta.env.BASE_URL +
    'media-file/' +
    blob.slice(blob.lastIndexOf('/') + 1)
  )
}
