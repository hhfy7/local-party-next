import '@/index.css'
import { useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { Brand } from '@/components/ui/CinemaUI'
import { ThemeSwitch } from '@/components/ui/ThemeSwitch'
import { RoomEntry } from '@/features/room/RoomEntry'
import { RoomPanel } from '@/features/room/RoomPanel'
import { VideoEmptyState } from '@/features/player/VideoEmptyState'
import { ArrivalContext, useSceneMotion } from '@/features/room/sceneMotion'
import { useAppStore } from '@/stores/useAppStore'
import { mountWings } from './wings'
import './coast.css'

// Render the same question, companion gulls and boat lights as a four-person
// room. No connection, invitation, media or chat actions in the study.
const users = ['林', '苏', '陈', '宁'].map((username, i) => ({
  id: String(i),
  clientId: String(i),
  username,
}))
useAppStore.setState({
  connected: true,
  socket: { id: users[0].id, connected: true },
  currentUser: users[0],
  hostId: users[0].id,
  users,
})
const audience = { count: users.length - 1, arrivals: [] }
const variant = new URLSearchParams(location.search).get('look') || 'coast'
document.documentElement.dataset.look = variant

function Lobby() {
  return (
    <main className="room-layout bg-page relative flex flex-col overflow-hidden">
      <header className="room-header">
        <Brand />
        <div className="flex items-center gap-2">
          <a
            href="#home"
            className="text-action text-muted flex min-h-11 items-center text-sm"
          >
            首页试映
          </a>
          <ThemeSwitch />
        </div>
      </header>
      <div className="room-body sidebar-open">
        <section className="cinema-main">
          <div className="stage-frame">
            <ArrivalContext value={audience}>
              <VideoEmptyState />
            </ArrivalContext>
          </div>
        </section>
        <RoomPanel open tab="chat" />
      </div>
    </main>
  )
}

function Study() {
  const [room, setRoom] = useState(location.hash === '#room')
  const motion = useSceneMotion()
  useLayoutEffect(() => {
    const change = () => setRoom(location.hash === '#room')
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  useLayoutEffect(() => {
    for (const node of document.querySelectorAll(
      '.home-content,.entry-title,.lobby-content,.cinema-room-panel',
    )) {
      node.inert = true
    }
    if (motion && variant === 'stars')
      return mountWings(document.querySelector('main'))
  }, [room, motion])
  return room ? <Lobby /> : <RoomEntry />
}

for (const name of ['paste', 'dragover', 'drop']) {
  window.addEventListener(
    name,
    event => {
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    true,
  )
}
createRoot(document.getElementById('root')).render(
  <MemoryRouter>
    <Study />
  </MemoryRouter>,
)
