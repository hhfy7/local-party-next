// Served in place of iframe_api only in the YouTube browser tests. Use a real
// media clock in an iframe. Like the official API, never send a seek event.
window.YT = {
  Player: class {
    constructor(node, { videoId, events, playerVars }) {
      const frame = document.createElement('iframe')
      frame.title = videoId
      this.frame = frame
      this.id = videoId
      if (
        playerVars.origin !== location.origin ||
        playerVars.autoplay !== 0 ||
        playerVars.playsinline !== 1 ||
        playerVars.fs !== (videoId === 'J0SsvMpSXv4' ? 0 : 1) ||
        !playerVars.controls
      )
        throw new Error('invalid player vars')
      node.replaceWith(frame)
      const video = frame.contentDocument.createElement('video')
      this.video = video
      video.addEventListener('play', () => {
        this.started = true
      })
      video.controls = true
      if (!playerVars.fs) video.controlsList.add('nofullscreen')
      video.muted = true
      video.style.width = '100%'
      video.style.height = '100vh'
      frame.contentDocument.body.style.margin = '0'
      frame.contentDocument.body.append(video)
      video.onloadedmetadata = () => events.onReady({ target: this })
      video.onplaying = video.onpause = video.onended = events.onStateChange
      video.onratechange = events.onPlaybackRateChange
      video.addEventListener('fixture-error', () =>
        events.onError({ data: 150 }),
      )
      fetch('/youtube-fixture.mp4')
        .then(r => r.blob())
        .then(blob => {
          if (frame.isConnected) video.src = URL.createObjectURL(blob)
        })
    }
    isMuted() {
      return this.video.muted
    }
    mute() {
      this.video.muted = true
    }
    getVolume() {
      return this.video.volume * 100
    }
    getCurrentTime() {
      return this.video.currentTime
    }
    getDuration() {
      return this.video.duration
    }
    getPlaybackRate() {
      return this.video.playbackRate
    }
    getAvailablePlaybackRates() {
      return [0.5, 1, 1.25, 1.5, 2]
    }
    getPlayerState() {
      return this.video.ended
        ? 0
        : this.video.paused
          ? this.started
            ? 2
            : 5
          : 1
    }
    getVideoUrl() {
      return 'https://www.youtube.com/watch?v=' + this.id
    }
    playVideo() {
      this.started = true
      void this.video.play().catch(() => {})
    }
    pauseVideo() {
      this.video.pause()
    }
    cueVideoById(id, time) {
      this.video.pause()
      this.video.currentTime = time
    }
    seekTo(time) {
      this.video.currentTime = time
    }
    setPlaybackRate(rate) {
      this.video.playbackRate = rate
    }
    destroy() {
      URL.revokeObjectURL(this.video.src)
      this.frame.remove()
    }
  },
}
window.onYouTubeIframeAPIReady()
