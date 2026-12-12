import { ErrorBoundary, type FallbackProps } from 'react-error-boundary'
import { useAppStore } from '@/stores/useAppStore'
import { Button } from './CinemaUI'

// Vite rethrows this same error to React.lazy. A failed lazy import stays
// rejected even if the React error boundary is reset.
const preloadErrors = new WeakSet<Error>()
window.addEventListener('vite:preloadError', event => {
  if (event.payload instanceof Error) preloadErrors.add(event.payload)
})

function ErrorFallback({ error, resetErrorBoundary }: FallbackProps) {
  const outdated = useAppStore(state => state.clientUpdate !== null)
  const loadFailed = error instanceof Error && preloadErrors.has(error)
  const title = loadFailed ? '页面资源加载失败' : '页面暂时无法显示'
  const detail = loadFailed
    ? outdated
      ? '网站已更新，请刷新页面加载新版本。'
      : '请检查网络连接，然后刷新页面。'
    : '可以重试当前页面。如果仍然失败，请刷新后重新进入房间。'
  return (
    <main
      role="alert"
      className="bg-page grid min-h-dvh place-items-center p-4"
    >
      <section className="border-line bg-panel max-w-sm rounded-2xl border p-6 text-center shadow-sm">
        <h1 className="text-body text-xl font-semibold">{title}</h1>
        <p className="text-muted mt-2 text-sm">{detail}</p>
        <div className="mt-4 flex justify-center gap-3">
          {!loadFailed && (
            <Button variant="primary" onClick={resetErrorBoundary}>
              重试
            </Button>
          )}
          <Button
            variant={loadFailed ? 'primary' : 'secondary'}
            onClick={() => window.location.reload()}
          >
            {loadFailed ? '立即刷新' : '刷新'}
          </Button>
        </div>
      </section>
    </main>
  )
}

export function AppErrorBoundary({ children }: { children: React.ReactNode }) {
  return (
    <ErrorBoundary
      FallbackComponent={ErrorFallback}
      onError={error => console.error('页面渲染失败', error)}
    >
      {children}
    </ErrorBoundary>
  )
}
