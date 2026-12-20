import { hasDecodedFrame } from './localMedia'

// Keep the current player and its file alive until the candidate decodes.
export async function verifyVideoFrame(file: File, signal: AbortSignal) {
  signal.throwIfAborted()
  const video = document.createElement('video')
  const listeners = new AbortController()
  const options = { signal: listeners.signal }
  const url = URL.createObjectURL(file)
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(new Error('新影片无法解码'))
      const check = () => {
        if (video.error) fail()
        else if (hasDecodedFrame(video)) resolve()
      }
      for (const event of ['loadeddata', 'canplay', 'resize', 'durationchange'])
        video.addEventListener(event, check, options)
      video.addEventListener('error', fail, options)
      video.addEventListener('abort', fail, options)
      signal.addEventListener('abort', () => reject(signal.reason), options)
      // Some browsers can decode only the audio track and never report an error.
      timeout = setTimeout(
        () => reject(new Error('等待新影片画面超时')),
        15_000,
      )
      video.muted = true
      video.preload = 'auto'
      video.src = url
    })
  } finally {
    clearTimeout(timeout)
    listeners.abort()
    URL.revokeObjectURL(url)
    video.removeAttribute('src')
    video.load()
  }
}
