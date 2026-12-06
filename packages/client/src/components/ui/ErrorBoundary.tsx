import { ErrorBoundary, type FallbackProps } from 'react-error-boundary'

function ErrorFallback({ resetErrorBoundary }: FallbackProps) {
  return (
    <main
      role="alert"
      className="bg-page grid min-h-dvh place-items-center p-4"
    >
      <section className="border-line bg-panel max-w-sm rounded-2xl border p-6 text-center shadow-sm">
        <h1 className="text-body text-xl font-semibold">页面暂时无法显示</h1>
        <p className="text-muted mt-2 text-sm">
          可以重试当前页面。如果仍然失败，请刷新后重新进入房间。
        </p>
        <div className="mt-4 flex justify-center gap-3">
          <button
            type="button"
            onClick={resetErrorBoundary}
            className="bg-accent text-on-accent min-h-11 rounded-xl px-4"
          >
            重试
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="border-line text-body min-h-11 rounded-xl border px-4"
          >
            刷新
          </button>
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
