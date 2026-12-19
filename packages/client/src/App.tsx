import { lazy, Suspense } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router'
import { Toaster } from 'react-hot-toast'
import { useAppStore } from '@/stores/useAppStore'
import { LandingPage } from '@/pages/LandingPage'
import { AppErrorBoundary } from '@/components/ui/ErrorBoundary'
import { ClientUpdateNotice } from '@/components/ui/ClientUpdateNotice'
import { LoadingScreen } from '@/components/ui/StatusScreens'
import { GlobalConnectionAlert } from '@/components/ui/GlobalConnectionAlert'

const AdminPage = lazy(() => import('@/features/admin/AdminPage'))

const RoomPage = lazy(() =>
  import('@/pages/RoomPage').then(module => ({ default: module.RoomPage })),
)

export function App() {
  const inRoom = useAppStore(s => !!s.currentUser)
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
        <Suspense fallback={<LoadingScreen />}>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/room/:roomId" element={<RoomPage />} />
          </Routes>
        </Suspense>
      </AppErrorBoundary>
    </BrowserRouter>
  )
}
