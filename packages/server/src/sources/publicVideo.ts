import { publicMediaUrl } from '@local-party/shared/videoLinks'
import { SourceError, type VideoResolver } from './types'

// Public files have a single part. Only the browser opens the media and
// determines its duration, after the host confirms the selection.
export const identifyPublicVideo: VideoResolver = async ({ videoId }) => {
  const url = publicMediaUrl(videoId)
  if (!url) throw new SourceError('invalid_input', '请粘贴公开的点播直链')
  const filename = decodeURIComponent(url.pathname.split('/').at(-1) ?? '')
  const title = filename
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim()
  return {
    videoId: url.href,
    title: title.slice(0, 300) || url.hostname + ' 视频',
    partLabel: '视频',
    selectedPartId: 'main',
    parts: [
      {
        player: 'native',
        part: { id: 'main', label: '视频', durationSeconds: 0 },
        resolve: async () => url.href,
      },
    ],
  }
}
