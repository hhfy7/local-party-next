import type { ReactNode } from 'react'

function Screen({
  title,
  detail,
  children,
}: {
  title: string
  detail: string
  children: ReactNode
}) {
  return (
    <main className="grid min-h-dvh place-items-center overflow-y-auto bg-gray-50 p-4">
      <section className="animate-fade-in-up w-full max-w-sm rounded-2xl border border-gray-200 bg-white p-6 text-center shadow-sm">
        <h1 className="text-xl font-semibold text-gray-900">{title}</h1>
        <p className="mt-3 text-sm text-gray-600">{detail}</p>
        <div className="mt-5 flex flex-col gap-3">{children}</div>
      </section>
    </main>
  )
}
const primary =
  'min-h-11 rounded-xl bg-indigo-700 px-4 font-semibold text-white transition-colors hover:bg-indigo-800 disabled:opacity-50'
const secondary =
  'min-h-11 rounded-xl border border-gray-200 px-4 font-semibold text-gray-700 transition-colors hover:bg-gray-50'

export function ErrorScreen({
  message,
  onBack,
}: {
  message: string
  onBack: () => void
}) {
  return (
    <Screen title="无法进入房间" detail={message}>
      <button type="button" onClick={onBack} className={primary}>
        返回首页
      </button>
    </Screen>
  )
}

export function RoomNotFoundScreen({
  roomId,
  onCreateNew,
  onBack,
  pending = false,
}: {
  roomId: string
  onCreateNew: () => void
  onBack: () => void
  pending?: boolean
}) {
  return (
    <Screen
      title="房间已失效"
      detail={`房间 ${roomId} 已关闭或过期。可以创建新的放映室。`}
    >
      <button
        type="button"
        disabled={pending}
        onClick={onCreateNew}
        className={primary}
      >
        {pending ? '正在创建…' : '立即新建房间'}
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={onBack}
        className={secondary}
      >
        回到首页
      </button>
    </Screen>
  )
}

export function LoadingScreen({ onBack }: { onBack?: () => void }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-gray-50 p-4">
      <div className="flex flex-col items-center gap-4">
        <span
          aria-hidden="true"
          className="h-9 w-9 animate-spin rounded-full border-3 border-indigo-600 border-t-transparent"
        />
        <p role="status" className="text-sm text-gray-600">
          正在进入房间…
        </p>
        {onBack && (
          <button type="button" className={secondary} onClick={onBack}>
            返回首页
          </button>
        )}
      </div>
    </main>
  )
}
