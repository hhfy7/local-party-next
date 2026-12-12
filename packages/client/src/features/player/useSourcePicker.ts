import { useCallback, useEffect, useEffectEvent, useState } from 'react'
import { useAppStore } from '@/stores/useAppStore'

export function useSourcePicker() {
  const hostId = useAppStore(s =>
    s.currentUser?.id === s.hostId ? s.hostId : null,
  )
  const revision = useAppStore(s => s.media.revision)
  const [draft, setDraft] = useState<{
    hostId: string
    revision: number
    link: string | undefined
  } | null>(null)
  const active =
    draft && draft.hostId === hostId && draft.revision === revision
      ? draft
      : null
  const open = useCallback(
    (link?: string) => {
      if (hostId) setDraft({ hostId, revision, link })
    },
    [hostId, revision],
  )
  const close = useCallback(() => setDraft(null), [])
  useVideoPaste(!!hostId && !active, open)
  return { active, open, close }
}

export function useVideoPaste(
  enabled: boolean,
  onPaste: (url: string) => void,
) {
  const accept = useEffectEvent(onPaste)
  useEffect(() => {
    if (!enabled) return
    const paste = (event: ClipboardEvent) => {
      if (
        event.defaultPrevented ||
        document.fullscreenElement ||
        document.querySelector('dialog[open],:popover-open')
      )
        return
      const el = event.target
      if (
        el instanceof HTMLElement &&
        (el.isContentEditable ||
          el.closest('input,textarea,select,[role="textbox"]'))
      )
        return
      const value = event.clipboardData?.getData('text/plain').trim()
      if (!value || !/^https?:\/\//i.test(value)) return
      event.preventDefault()
      accept(value)
    }
    document.addEventListener('paste', paste)
    return () => document.removeEventListener('paste', paste)
  }, [enabled])
}
