import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { expect, type Download, type Page } from '@playwright/test'

// Keep memory bounded even for the 8 GiB case. Larger reads reduce the number
// of async iterations while hashing every byte, including sparse MP4 padding.
export async function fileSha256(path: string) {
  const hash = createHash('sha256')
  const stream = createReadStream(path, { highWaterMark: 1024 ** 2 })
  for await (const chunk of stream) hash.update(chunk)
  return hash.digest('hex')
}

export async function verifyDownload(path: string, download: Download) {
  // Hash the source while Chromium finishes exporting the destination.
  const [source, exported] = await Promise.all([
    fileSha256(path),
    download.path().then(file => fileSha256(file!)),
  ])
  expect(exported).toBe(source)
}

export async function verifySavedFile(path: string, page: Page, name: string) {
  const [source, saved] = await Promise.all([
    fileSha256(path),
    page.evaluate(async name => {
      const root = await navigator.storage.getDirectory()
      const handle = await root.getFileHandle(name)
      const bytes = await (await handle.getFile()).arrayBuffer()
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      return Array.from(new Uint8Array(digest), byte =>
        byte.toString(16).padStart(2, '0'),
      ).join('')
    }, name),
  ])
  expect(saved).toBe(source)
}

export function videoSha256(page: Page) {
  return page.locator('video').evaluate(async (video: HTMLVideoElement) => {
    const bytes = await (
      await fetch(video.currentSrc || video.src)
    ).arrayBuffer()
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(digest), byte =>
      byte.toString(16).padStart(2, '0'),
    ).join('')
  })
}
