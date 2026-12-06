import { MAX_USERNAME_LEN } from '@local-party/shared'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useAppStore } from '@/stores/useAppStore'

export function NameEditor({ nickname }: { nickname: string }) {
  const socket = useAppStore(state => state.socket)
  const inputId = useId()
  const editButton = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const composing = useRef(false)
  const [draft, setDraft] = useState(nickname)
  const [editing, setEditing] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!editing && restoreFocus.current) {
      editButton.current?.focus()
      restoreFocus.current = false
    }
  }, [editing])

  const close = () => {
    restoreFocus.current = true
    composing.current = false
    setEditing(false)
  }

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pending || composing.current) return
    const name = draft.trim()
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
    <section className="border-line bg-page rounded-xl border p-3">
      {editing ? (
        <form onSubmit={save}>
          <label htmlFor={inputId} className="text-body text-sm font-semibold">
            昵称
          </label>
          <input
            id={inputId}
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
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || composing.current) {
                if (event.key === 'Enter') event.preventDefault()
              } else if (event.key === 'Escape' && !pending) {
                event.preventDefault()
                close()
              }
            }}
            className="border-line bg-panel text-body focus-visible:outline-accent mt-1 min-h-11 w-full rounded-lg border px-3 text-base focus-visible:outline-2"
          />
          {error && (
            <p
              id={`${inputId}-error`}
              role="alert"
              className="text-danger mt-2 text-sm"
            >
              {error}
            </p>
          )}
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={close}
              className="text-body hover:bg-line min-h-11 rounded-lg px-3 text-sm font-semibold disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={pending}
              className="bg-accent text-on-accent hover:bg-accent-hover min-h-11 rounded-lg px-4 text-sm font-semibold disabled:opacity-50"
            >
              {pending ? '保存中…' : '保存昵称'}
            </button>
          </div>
        </form>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-muted text-xs font-semibold">我的昵称</p>
            <p className="text-body mt-0.5 font-bold break-words">{nickname}</p>
          </div>
          <button
            type="button"
            ref={editButton}
            onClick={() => {
              setDraft(nickname)
              setError('')
              setEditing(true)
            }}
            className="border-line bg-panel text-accent hover:border-accent hover:bg-accent-soft min-h-11 shrink-0 rounded-lg border px-3 text-sm font-semibold"
          >
            修改昵称
          </button>
        </div>
      )}
    </section>
  )
}
