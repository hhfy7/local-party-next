import React from 'react'
import { createRoot } from 'react-dom/client'
import '@videojs/react/video/skin.css'
import {
  VideoPlayer as Preset,
  videoFeatures,
  VideoSkin,
  Video,
} from '@videojs/react/video'
import { createPlayer, features } from '@videojs/react'
const Auto = createPlayer({
  features: [...videoFeatures, features.orientationLock],
}).Player
const VideoPlayer = location.search.includes('auto') ? Auto : Preset
const url = new URLSearchParams(location.search).has('portrait')
  ? '/portrait.mp4'
  : '/small-video.mp4'
createRoot(document.getElementById('root')).render(
  <VideoPlayer
    {...(VideoPlayer === Auto ? { orientationLockType: 'auto' } : {})}
  >
    <VideoSkin style={{ width: '100%', aspectRatio: '16/9' }}>
      <Video src={url} playsInline muted />
    </VideoSkin>
  </VideoPlayer>,
)
