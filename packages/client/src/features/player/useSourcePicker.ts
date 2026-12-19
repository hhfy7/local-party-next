import { useCallback, useEffect, useEffectEvent, useState } from 'react'
import { roomFile, sameFile, type FileIdentity } from '@local-party/shared'
import type { Publication } from './localMedia'
import {
  inputUrl,
  pickerLink,
  type VideoInput,
} from '@local-party/shared/videoLinks'
import { useAppStore } from '@/stores/useAppStore'

export function useSourcePicker(
  publication: Publication = null,
  file: FileIdentity | null = null,
) {
  const hostId = useAppStore(s =>
    s.currentUser?.id === s.hostId ? s.hostId : null,
  )
  const revision = useAppStore(s => s.media.revision)
  // The host can start a new draft while the current local preview is
  // withdrawing its predecessor or waiting for its own publication.
  const scope = useAppStore(s => {
    const media = s.media
    if (publication && publication.requestId === s.requestId) {
      const offset = media.revision - publication.revision
      if (
        offset === -1 ||
        offset === 0 ||
        (offset === 1 && sameFile(file, roomFile(media)))
      )
        return publication
    }
    return media.revision
  })
  const [draft, setDraft] = useState<{
    hostId: string
    scope: typeof scope
    messageId: string | undefined
    link: string | undefined
    clipboard?: VideoClipboard | undefined
  } | null>(null)
  const available = useAppStore(
    s =>
      !draft?.messageId ||
      s.messages.some(
        m =>
          m.id === draft.messageId &&
          m.type === 'recommendation' &&
          m.state.status === 'ready',
      ),
  )
  const active =
    draft && available && draft.hostId === hostId && draft.scope === scope
      ? {
          link: draft.link,
          messageId: draft.messageId,
          clipboard: draft.clipboard,
          revision,
        }
      : null
  const open = useCallback(
    (link?: string, messageId?: string) => {
      if (hostId) setDraft({ hostId, scope, link, messageId })
    },
    [hostId, scope],
  )
  const paste = useCallback(() => {
    if (hostId)
      setDraft({
        hostId,
        scope,
        messageId: undefined,
        link: '',
        clipboard: readVideoClipboard(),
      })
  }, [hostId, scope])
  const close = useCallback(() => setDraft(null), [])
  if (draft && !active) setDraft(null)
  const starting = useAppStore(s => !!s.quickStart)
  useVideoPaste(!!hostId && !active && !starting, link => open(inputUrl(link)))
  return { active, open, paste, close }
}

export type VideoClipboard = Promise<{ link: VideoInput } | { error: string }>
export const pasteManually = '浏览器无法读取剪贴板，请在这里粘贴。'

// Read during the actual click, before the picker mounts. Only a parsed video
// or a local explanation can survive the permission prompt.
export function readVideoClipboard(): VideoClipboard | undefined {
  try {
    if (!navigator.clipboard?.readText) return
    return navigator.clipboard
      .readText()
      .then(text => {
        if (!text.trim()) return { error: '剪贴板为空，请在这里粘贴。' }
        const link = pickerLink(text)
        return link.success ? { link } : { error: link.error }
      })
      .catch(() => ({ error: '未获准读取剪贴板，请在这里粘贴。' }))
  } catch {
    return
  }
}

export function useVideoPaste(
  enabled: boolean,
  onPaste: (link: VideoInput) => void,
) {
  const accept = useEffectEvent(onPaste)
  useEffect(() => {
    if (!enabled) return
    const paste = (event: ClipboardEvent) => {
      if (
        event.defaultPrevented ||
        document.fullscreenElement ||
        document.querySelector(
          'dialog[open],:popover-open,[data-page-fullscreen="true"]',
        )
      )
        return
      const el = event.target
      if (
        el instanceof Element &&
        el.closest('input,textarea,select,[role="textbox"],[contenteditable]')
      )
        return
      const value = event.clipboardData?.getData('text/plain').trim()
      if (!value) return
      const link = pickerLink(value)
      if (!link.success) return
      event.preventDefault()
      accept(link)
    }
    document.addEventListener('paste', paste)
    return () => document.removeEventListener('paste', paste)
  }, [enabled])
}
