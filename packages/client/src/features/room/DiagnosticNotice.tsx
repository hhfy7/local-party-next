import { OverlayPresence } from '@/components/ui/OverlayPresence'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { Dialog } from '@/components/ui/Dialog'
import { TemporaryStorage } from '@/features/transfer/TemporaryStorage'
import { useAppStore } from '@/stores/useAppStore'
import { useState } from 'react'

function DiagnosticNotice() {
  return (
    <div className="text-muted space-y-3 leading-relaxed">
      <p>入房后，浏览器会自动上报播放和传输状态，帮助网站管理员排查故障。</p>
      <section>
        <h3 className="text-body font-semibold">管理员能看到什么？</h3>
        <p>
          管理员能看到房间号、房间名、昵称、播放和传输状态，包括分享双方、直连诊断、写入进度和故障。实时页显示来源、分
          P、时长、房主进度、倍速及跟随播放时的近似位置和偏差，不显示片名或链接。
        </p>
        <p>
          分享文件时，传输双方和管理员可查看浏览器提供的原始 IP
          地址、端口、本地主机名及探测结果。直连诊断和失败详情会保存在场次记录及服务器日志中。
        </p>
      </section>
      <section>
        <h3 className="text-body font-semibold">视频从哪里来？</h3>
        <p>
          本地视频在你的设备上播放，分享时通过 P2P 直传给接收者。哔哩哔哩和
          YouTube 视频由各自的平台直接提供。
        </p>
      </section>
      <section>
        <h3 className="text-body font-semibold">推荐影片时会访问哪些网站？</h3>
        <p>
          创建页粘贴或输入支持的链接时，浏览器在建房前仅发送整理后的视频链接，用于显示片名和封面。预览、发送推荐或房主私下选片时，服务器向哔哩哔哩或
          YouTube
          查询影片信息。聊天草稿和仅发文字不会查询。房主私下预览会加载封面。聊天推荐卡进入可见区域时自动加载封面。点封面可关闭，点「显示封面」可恢复，本机会记住选择。加载图片时浏览器直接连接
          hdslb.com 或 i.ytimg.com，图片站可见你的 IP，不会收到房间网址。
        </p>
      </section>
      <section>
        <h3 className="text-body font-semibold">记录保留多久？</h3>
        <p>
          房号、房间名、昵称和关键事件会写入场次记录及服务器日志。场次记录保留 7
          天，管理员关房操作保留 30
          天。主机运维人员可查看日志，按部署配置轮转。个人播放位置不写入历史和日志。
        </p>
      </section>
      <TemporaryStorage />
    </div>
  )
}

export function DiagnosticNoticeButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        className="text-action text-muted -my-3 flex min-h-11 items-center gap-1.5 self-center text-[13px] [&_svg]:size-4"
        onClick={() => setOpen(true)}
      >
        <ControlIcon name="info" />
        入房后会自动上报什么？
      </button>
      <OverlayPresence>
        {open && (
          <Dialog title="数据与隐私" sheet onCancel={() => setOpen(false)}>
            <button
              type="button"
              aria-label="关闭"
              className="icon-action text-muted absolute top-3 right-2 grid size-11 place-items-center"
              onClick={() => setOpen(false)}
            >
              <ControlIcon name="close" />
            </button>
            <div className="-m-1 max-h-[calc(100dvh-8rem-env(safe-area-inset-bottom))] overflow-y-auto overscroll-contain p-1">
              <DiagnosticNotice />
            </div>
          </Dialog>
        )}
      </OverlayPresence>
    </>
  )
}

export function SessionInfo() {
  const sessionId = useAppStore(s => s.instanceId)
  const nickname = useAppStore(s => s.currentUser?.username)
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const value = sessionId ?? ''
  return (
    <div className="member-session border-line text-muted border-t text-xs wrap-anywhere">
      {sessionId && (
        <a
          className="text-action flex min-h-11 items-center justify-between gap-2"
          href={
            import.meta.env.BASE_URL +
            'admin?selected=' +
            encodeURIComponent(sessionId)
          }
          target="_blank"
          rel="noopener noreferrer"
        >
          <strong>
            管理本场 <span aria-hidden="true">↗</span>
          </strong>
          <span>需站点管理口令</span>
        </a>
      )}
      <details
        className="pb-2"
        onToggle={event => setOpen(event.currentTarget.open)}
      >
        <summary className="min-h-11 cursor-pointer py-3">
          场次与诊断说明
        </summary>
        {open && <DiagnosticNotice />}
        <label className="mt-2 block">
          场次编号 · {nickname}
          <input
            aria-label="本场编号"
            readOnly
            value={value}
            className="text-body my-1 block min-h-11 w-full rounded font-mono select-all"
            onFocus={e => e.target.select()}
          />
        </label>
        <button
          className="text-action text-accent min-h-11 py-2 font-semibold"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value)
              setCopied(true)
            } catch {
              document
                .querySelector<HTMLInputElement>('[aria-label="本场编号"]')
                ?.select()
            }
          }}
        >
          {copied ? '已复制' : '复制场次编号'}
        </button>
      </details>
    </div>
  )
}
