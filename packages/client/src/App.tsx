import { lazy, Suspense, useEffect, useRef } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router'
import { Toaster } from 'react-hot-toast'
import { useAppStore } from '@/stores/useAppStore'
import { watchForegroundConnection } from '@/features/room/foregroundConnection'
import { EntryBounds, type SceneBounds } from '@/features/room/sceneMotion'
import { LandingPage } from '@/pages/LandingPage'
import { AppErrorBoundary } from '@/components/ui/ErrorBoundary'
import { ClientUpdateNotice } from '@/components/ui/ClientUpdateNotice'
import { LoadingScreen } from '@/features/room/StatusScreens'
import { GlobalConnectionAlert } from '@/components/ui/GlobalConnectionAlert'

const AdminPage = lazy(() => import('@/features/admin/AdminPage'))

const RoomPage = lazy(() =>
  import('@/pages/RoomPage').then(module => ({ default: module.RoomPage })),
)

export function App() {
  const bounds = useRef<SceneBounds | null>(null)
  const inRoom = useAppStore(s => !!s.currentUser)
  const socket = useAppStore(s => s.socket)
  useEffect(() => {
    if (!socket) return
    return watchForegroundConnection(socket)
  }, [socket])
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <Toaster
        position="bottom-center"
        toastOptions={{
          className: 'shadow-lg rounded-xl font-medium text-sm max-w-[90vw]',
          duration: 3000,
          style: {
            marginBottom: 'calc(8px + env(safe-area-inset-bottom))',
            background: 'var(--panel)',
            color: 'var(--body)',
            border: '1px solid var(--line)',
          },
        }}
      />
      <GlobalConnectionAlert />
      <AppErrorBoundary>
        {!inRoom && <ClientUpdateNotice />}
        <EntryBounds value={bounds}>
          <Suspense fallback={<LoadingScreen />}>
            <Routes>
              <Route path="/" element={<LandingPage />} />
              <Route
                path="/admin"
                element={
                  <Suspense
                    fallback={
                      <main
                        className="grid min-h-dvh place-items-center"
                        role="status"
                      >
                        正在加载房间管理…
                      </main>
                    }
                  >
                    <AdminPage />
                  </Suspense>
                }
              />
              <Route path="/room/:roomId" element={<RoomPage />} />
            </Routes>
          </Suspense>
        </EntryBounds>
      </AppErrorBoundary>
    </BrowserRouter>
  )
}
