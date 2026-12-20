import { Component, createRef, type RefObject } from 'react'

interface Props {
  video: RefObject<HTMLVideoElement | null>
  session: string
  source: string
  ready: boolean
}

// The video element survives an episode change, but assigning src immediately
// discards its pixels. Read the old picture before React mutates the DOM. A
// layout effect on the new episode would already see the empty decoder.
export class PlayerCurtain extends Component<Props> {
  private curtain = createRef<HTMLDivElement>()

  override getSnapshotBeforeUpdate(previous: Props) {
    const {
      video: { current: video },
      session,
      source,
    } = this.props
    if (
      !previous.ready ||
      previous.session === session ||
      previous.source === source ||
      !video ||
      video.readyState < 2 ||
      !video.videoWidth ||
      !video.videoHeight
    )
      return null

    const stage = this.curtain.current
    if (!stage?.clientWidth || !stage.clientHeight) return null
    const still = document.createElement('canvas')
    // One display-only frame per cut. Never read back or export CDN pixels.
    const scale = Math.min(
      1,
      Math.min(
        1280,
        Math.max(video.clientWidth, video.clientHeight) * devicePixelRatio,
      ) / Math.max(video.videoWidth, video.videoHeight),
    )
    still.width = Math.max(1, Math.round(video.videoWidth * scale))
    still.height = Math.max(1, Math.round(video.videoHeight * scale))
    const ctx = still.getContext('2d')
    if (!ctx) return null
    try {
      ctx.drawImage(video, 0, 0, still.width, still.height)
    } catch {
      // Some platform decoders cannot supply a drawable frame.
      return null
    }
    still.className = 'episode-still'
    // Respect caption clearance and the phone's fixed controls.
    still.style.top = (video.offsetTop / stage.clientHeight) * 100 + '%'
    still.style.height = (video.clientHeight / stage.clientHeight) * 100 + '%'
    return still
  }

  override componentDidUpdate(
    previous: Props,
    _state: unknown,
    snapshot?: HTMLCanvasElement | null,
  ) {
    const stage = this.curtain.current
    if (!stage) return
    if (snapshot) {
      stage.querySelector('.episode-still')?.remove()
      stage.append(snapshot)
    }
    if (previous.ready || !this.props.ready) return
    const still = stage.querySelector('.episode-still')
    if (!still) return
    const clear = () => still.remove()
    const fade = stage
      .getAnimations()
      .find(
        a => 'transitionProperty' in a && a.transitionProperty === 'opacity',
      )
    if (fade) void fade.finished.then(clear, clear)
    else clear()
  }

  override render() {
    return (
      <div className="player-curtain" aria-hidden="true" ref={this.curtain}>
        <div className="curtain-art" />
      </div>
    )
  }
}
