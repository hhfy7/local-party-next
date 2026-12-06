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
    <main className="bg-page grid min-h-dvh place-items-center overflow-y-auto p-4">
      <section className="animate-fade-in-up border-line bg-panel w-full max-w-sm rounded-2xl border p-6 text-center shadow-sm">
        <h1 className="text-body text-xl font-semibold">{title}</h1>
        <p className="text-muted mt-3 text-sm">{detail}</p>
        <div className="mt-5 flex flex-col gap-3">{children}</div>
      </section>
    </main>
  )
}
const primary =
  'min-h-11 rounded-xl bg-accent px-4 font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-50'
const secondary =
  'min-h-11 rounded-xl border border-line px-4 font-semibold text-body transition-colors hover:bg-page'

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
    <main className="bg-page grid min-h-dvh place-items-center p-4">
      <div className="flex flex-col items-center gap-4">
        <span
          aria-hidden="true"
          className="border-accent h-9 w-9 animate-spin rounded-full border-3 border-t-transparent"
        />
        <p role="status" className="text-muted text-sm">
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
