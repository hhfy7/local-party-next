import React from 'react'
import { createRoot } from 'react-dom/client'
import Artplayer from 'artplayer'
import { MediaPlayer, MediaProvider } from '@vidstack/react'
import {
  DefaultVideoLayout,
  defaultLayoutIcons,
} from '@vidstack/react/player/layouts/default'
import '@vidstack/react/player/styles/default/theme.css'
import '@vidstack/react/player/styles/default/layouts/video.css'
const params = new URLSearchParams(location.search)
const url = params.has('portrait') ? '/portrait.mp4' : '/small-video.mp4'
const root = document.querySelector('#root')
if (params.has('art')) {
  window.art = new Artplayer({
    container: root,
    url,
    fullscreen: true,
    autoOrientation: true,
    muted: true,
  })
} else {
  createRoot(root).render(
    <MediaPlayer
      src={url}
      muted
      playsInline
      load="eager"
      style={{ width: '100%', height: '100%' }}
    >
      <MediaProvider />
      <DefaultVideoLayout icons={defaultLayoutIcons} />
    </MediaPlayer>,
  )
}
