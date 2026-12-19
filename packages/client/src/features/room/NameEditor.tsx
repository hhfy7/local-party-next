import { MAX_USERNAME_LEN, normalizeNickname } from '@local-party/shared'
import { useId, useRef, useState, type FormEvent } from 'react'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { useAppStore } from '@/stores/useAppStore'

export function NameEditor({
  nickname,
  close,
}: {
  nickname: string
  close: () => void
}) {
  const socket = useAppStore(state => state.socket)
  const inputId = useId()
  const composing = useRef(false)
  const [draft, setDraft] = useState(nickname)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pending || composing.current) return
    const name = normalizeNickname(draft)
    if (!name) {
      setError('请输入昵称')
      return
    }
    if (name === nickname) {
      close()
      return
    }
    if (!socket?.connected) {
      setError('房间连接已断开，请重连后重试')
      return
    }

    setPending(true)
    setError('')
    try {
      const reply = await socket
        .timeout(5000)
        .emitWithAck('update_nickname', name)
      if (reply.success) close()
      else setError(reply.error || '无法更新昵称')
    } catch {
      setError('无法确认昵称已更新，请检查连接后重试')
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      aria-label="修改昵称"
      onSubmit={save}
      className="member-editor"
      aria-busy={pending}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || composing.current) {
          if (event.key === 'Enter') event.preventDefault()
        } else if (event.key === 'Escape' && !pending) {
          event.preventDefault()
          event.stopPropagation()
          close()
        }
      }}
    >
      <div className="member-fields">
        <input
          aria-label="昵称"
          onFocus={event => event.currentTarget.select()}
          autoFocus
          maxLength={MAX_USERNAME_LEN}
          readOnly={pending}
          value={draft}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${inputId}-error` : undefined}
          onChange={event => {
            setDraft(event.target.value)
            setError('')
          }}
          onCompositionStart={() => {
            composing.current = true
          }}
          onCompositionEnd={() => {
            composing.current = false
          }}
          className="border-line bg-panel text-body focus:outline-accent min-h-11 min-w-0 rounded-lg border px-1.5 text-base focus:outline-2 focus:-outline-offset-2"
        />
        <button
          type="submit"
          disabled={pending}
          aria-label="保存昵称"
          title="保存昵称"
          className="bg-accent text-on-accent hover:bg-accent-hover grid size-11 shrink-0 place-items-center rounded-lg disabled:opacity-50"
        >
          {pending ? (
            <span aria-hidden="true">…</span>
          ) : (
            <ControlIcon name="check" />
          )}
        </button>
        <button
          type="button"
          aria-label="取消"
          title="取消"
          disabled={pending}
          onClick={close}
          className="text-muted hover:bg-line grid size-11 shrink-0 place-items-center rounded-lg disabled:opacity-50"
        >
          <ControlIcon name="close" />
        </button>
      </div>
      {error && (
        <p
          id={`${inputId}-error`}
          role="alert"
          className="text-danger mt-2 text-sm"
        >
          {error}
        </p>
      )}
    </form>
  )
}
