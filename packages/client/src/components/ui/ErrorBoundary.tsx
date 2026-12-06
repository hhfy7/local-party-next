import { ErrorBoundary, type FallbackProps } from 'react-error-boundary'

function ErrorFallback({ resetErrorBoundary }: FallbackProps) {
  return (
    <main
      role="alert"
      className="grid min-h-dvh place-items-center bg-gray-50 p-4"
    >
      <section className="max-w-sm rounded-2xl border border-gray-200 bg-white p-6 text-center shadow-sm">
        <h1 className="text-xl font-semibold text-gray-900">
          页面暂时无法显示
        </h1>
        <p className="mt-2 text-sm text-gray-600">
          可以重试当前页面。如果仍然失败，请刷新后重新进入房间。
        </p>
        <div className="mt-4 flex justify-center gap-3">
          <button
            type="button"
            onClick={resetErrorBoundary}
            className="min-h-11 rounded-xl bg-indigo-700 px-4 text-white"
          >
            重试
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="min-h-11 rounded-xl border border-gray-200 px-4 text-gray-700"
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
