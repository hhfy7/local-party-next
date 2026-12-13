import { ControlIcon } from '@/components/icons/ControlIcon'
import { Dialog } from '@/components/ui/Dialog'
import { useAppStore } from '@/stores/useAppStore'
import { useState } from 'react'

function DiagnosticNotice() {
  return (
    <div className="text-muted space-y-3 leading-relaxed">
      <p>入房后，浏览器会自动上报播放和传输状态，帮助网站管理员排查故障。</p>
      <section>
        <h3 className="text-body font-semibold">管理员能看到什么？</h3>
        <p>
          后台实时显示房间号、房间名、成员昵称和状态。影片信息仅显示来源、分 P
          序号、时长、房主的播放进度和倍速，不显示片名或链接。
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
          发送推荐或房主私下选片后，服务器向哔哩哔哩或 YouTube
          查询影片信息。聊天草稿和仅发文字不会查询。房主私下预览会加载封面。聊天推荐卡进入可见区域时自动加载封面。点封面可关闭，点「显示封面」可恢复，本机会记住选择。加载图片时浏览器直接连接
          hdslb.com 或 i.ytimg.com，图片站可见你的 IP，不会收到房间网址。
        </p>
      </section>
      <section>
        <h3 className="text-body font-semibold">记录保留多久？</h3>
        <p>
          场次记录保留 7
          天，用代号区分成员，不保存精确播放进度。管理员关房记录保留 30 天。
        </p>
      </section>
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
          <DiagnosticNotice />
        </Dialog>
      )}
    </>
  )
}

export function SessionInfo() {
  const sessionId = useAppStore(s => s.instanceId)
  const alias = useAppStore(s => s.alias)
  const [copied, setCopied] = useState(false)
  const value = `${sessionId} · ${alias}`
  return (
    <details className="border-line text-muted border-t px-4 py-2 text-xs">
      <summary className="cursor-pointer py-1">场次与诊断说明</summary>
      <DiagnosticNotice />
      <label className="mt-2 block">
        场次编号 · 本人代号
        <input
          aria-label="场次编号与代号"
          readOnly
          value={value}
          className="text-body my-1 block w-full rounded font-mono select-all"
          onFocus={e => e.target.select()}
        />
      </label>
      <button
        className="text-action text-accent py-2 font-semibold"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value)
            setCopied(true)
          } catch {
            document
              .querySelector<HTMLInputElement>('[aria-label="场次编号与代号"]')
              ?.select()
          }
        }}
      >
        {copied ? '已复制' : '复制场次与代号'}
      </button>
    </details>
  )
}
