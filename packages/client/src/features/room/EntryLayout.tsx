import type { ReactNode, Ref } from 'react'
import { MaintenanceNotice } from '@/components/ui/MaintenanceNotice'
import { Brand } from '@/components/ui/CinemaUI'
import { ThemeSwitch } from '@/components/ui/ThemeSwitch'
import './entry.css'
import { preventFileNavigation, useFileDrop } from '@/components/ui/useFileDrop'
import { ScreeningArt, type SkyRef } from './ScreeningArt'
import type { useQuickStart } from './useQuickStart'

type ArtProps = {
  picker?: ReturnType<typeof useQuickStart> | undefined
  sky?: Ref<SkyRef> | undefined
  invitation?: boolean | undefined
}

function EntryArt({ picker, sky, invitation }: ArtProps) {
  const { dragging, handlers } = useFileDrop(files => picker?.drop(files), {
    enabled: !!picker?.enabled,
  })
  return (
    <section
      className="entry-art"
      aria-label={picker?.creating ? '拖入本地影片' : undefined}
      data-dragging={dragging || undefined}
      {...handlers}
    >
      <ScreeningArt entry ref={sky} />
      <div className="entry-title">
        <h1>
          {invitation ? '朋友邀你一起看' : '和朋友一起看'}
          <span>。</span>
        </h1>
        {picker && (
          <p className="entry-description">
            {invitation
              ? '房主控制播放，大家同步看视频。'
              : '同步看视频，边看边聊。无需注册。'}
          </p>
        )}
        {picker?.creating && (
          <div className="entry-paste">
            <span>把本地影片拖到这里，或</span>
            <button
              ref={picker.desktop}
              type="button"
              className="min-h-11 font-semibold underline underline-offset-4"
              disabled={picker.pending}
              onClick={picker.paste}
            >
              {picker.pasteLabel}
            </button>
            <kbd className="font-sans text-sm">⌘ / Ctrl + V</kbd>
          </div>
        )}
      </div>
      {dragging && (
        <div className="drop-location" role="status">
          <strong>松开核对影片</strong>
        </div>
      )}
    </section>
  )
}

export function EntryLayout({
  picker,
  sky,
  children,
  invitation,
}: ArtProps & { children: ReactNode }) {
  return (
    <main
      className="cinema-home"
      onDragOver={preventFileNavigation}
      onDrop={preventFileNavigation}
    >
      <MaintenanceNotice />
      <header className="cinema-topbar">
        <Brand />
        <div className="flex items-center gap-2">
          {picker && !invitation && (
            <a
              className="text-action text-muted flex min-h-11 items-center gap-1 text-sm"
              title="需站点管理口令"
              href={import.meta.env.BASE_URL + 'admin'}
            >
              <svg
                aria-hidden="true"
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
              >
                <path d="M12 2 3 6v5q0 7 9 11 9-4 9-11V6Z" />
                <path d="m8 11 3 3 5-5" />
              </svg>
              站点管理
            </a>
          )}
          <ThemeSwitch />
        </div>
      </header>
      <div className="home-split">
        <EntryArt picker={picker} sky={sky} invitation={invitation} />
        <section className="home-content">{children}</section>
      </div>
    </main>
  )
}
