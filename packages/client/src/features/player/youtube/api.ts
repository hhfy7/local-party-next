// Only the documented YouTube IFrame API is used. The player owns all media URLs.
export interface Player {
  isMuted(): boolean
  getVolume(): number
  mute(): void
  getCurrentTime(): number
  getDuration(): number
  getPlayerState(): number
  getPlaybackRate(): number
  getAvailablePlaybackRates(): number[]
  getVideoUrl(): string
  playVideo(): void
  pauseVideo(): void
  seekTo(time: number, allowSeekAhead: boolean): void
  setPlaybackRate(rate: number): void
  cueVideoById(id: string, startSeconds: number): void
  destroy(): void
}

interface Options {
  width: string
  height: string
  videoId: string
  playerVars: {
    origin: string
    playsinline: 1
    autoplay: 0
    controls: 1
    fs: 0 | 1
  }
  events: {
    onReady: (event: { target: Player }) => void
    onStateChange: () => void
    onPlaybackRateChange: () => void
    onAutoplayBlocked: () => void
    onError: (event: { data: number }) => void
  }
}
type Constructor = new (el: HTMLElement, options: Options) => Player
declare global {
  interface Window {
    YT?: { Player?: Constructor }
    onYouTubeIframeAPIReady?: () => void
  }
}

let loading: Promise<Constructor> | undefined

export function loadPlayer(): Promise<Constructor> {
  if (window.YT?.Player) return Promise.resolve(window.YT.Player)
  if (loading) return loading
  loading = new Promise<Constructor>((resolve, reject) => {
    const script = document.createElement('script')
    const finish = () => {
      clearTimeout(timer)
      delete window.onYouTubeIframeAPIReady
      script.onerror = null
      if (window.YT?.Player) resolve(window.YT.Player)
      else {
        script.remove()
        loading = undefined
        reject(new Error('YouTube API unavailable'))
      }
    }
    const timer = setTimeout(finish, 15000)
    window.onYouTubeIframeAPIReady = finish
    script.src = 'https://www.youtube.com/iframe_api'
    script.referrerPolicy = 'strict-origin-when-cross-origin'
    script.onerror = finish
    document.head.appendChild(script)
  })
  return loading
}

export function playerError(code: number) {
  switch (code) {
    case 2:
      return 'YouTube 视频编号无效'
    case 100:
      return '视频已被移除或设为私密'
    case 101:
    case 150:
      return '此视频不允许在站外播放'
    case 153:
      return 'YouTube 无法确认本站来源，请检查浏览器的来源设置'
    case 5:
      return '当前浏览器无法播放此 YouTube 视频'
    default:
      return 'YouTube 播放失败，请检查网络或视频权限'
  }
}
