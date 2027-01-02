import { useCallback, useEffect, useEffectEvent, useState } from 'react'
import { roomFile, sameFile, type FileIdentity } from '@local-party/shared'
import { publicationIntent, type Publication } from './localMedia'
import {
  inputUrl,
  pickerLink,
  type VideoInput,
} from '@local-party/shared/videoLinks'
import { clipboardFailure } from '@/utils/clipboardFailure'
import { useAppStore } from '@/stores/useAppStore'

export function useSourcePicker(
  publication: Publication = null,
  file: FileIdentity | null = null,
  disabled = false,
) {
  const requestId = useAppStore(s =>
    disabled ? null : (publicationIntent(s)?.requestId ?? null),
  )
  const revision = useAppStore(s => s.media.revision)
  // A new draft can survive the first preview becoming the room film.
  const scope = useAppStore(s => {
    const media = s.media
    if (publication && publication.requestId === s.requestId) {
      const offset = media.revision - publication.revision
      if (offset === 0 || (offset === 1 && sameFile(file, roomFile(media))))
        return publication
    }
    return media.revision
  })
  const [draft, setDraft] = useState<{
    requestId: string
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
    draft && available && draft.requestId === requestId && draft.scope === scope
      ? {
          link: draft.link,
          messageId: draft.messageId,
          clipboard: draft.clipboard,
          revision,
        }
      : null
  const open = useCallback(
    (link?: string, messageId?: string) => {
      if (requestId) setDraft({ requestId, scope, link, messageId })
    },
    [requestId, scope],
  )
  const paste = useCallback(() => {
    if (requestId)
      setDraft({
        requestId,
        scope,
        messageId: undefined,
        link: '',
        clipboard: readVideoClipboard(),
      })
  }, [requestId, scope])
  const close = useCallback(() => setDraft(null), [])
  if (draft && !active) setDraft(null)
  const starting = useAppStore(s => !!s.quickStart)
  useVideoPaste(!!requestId && !active && !starting, link =>
    open(inputUrl(link)),
  )
  return { active, open, paste, close }
}

export type VideoClipboard = Promise<{ link: VideoInput } | { error: string }>
export const pasteManually = '浏览器无法读取剪贴板，请在这里粘贴。'

export function readVideoClipboard(): VideoClipboard | undefined {
  return readClipboardText()?.then(result => {
    if ('error' in result) return result
    const link = pickerLink(result.text)
    return link.success ? { link } : { error: link.error }
  })
}

// Read during the click. Keep unrelated clipboard contents out of UI state.
export function readClipboardText():
  Promise<{ text: string } | { error: string }> | undefined {
  function warn(method: string, error?: unknown) {
    console.warn('读取视频链接剪贴板失败', clipboardFailure(method, error))
  }
  try {
    if (!navigator.clipboard?.readText) {
      warn('unavailable')
      return
    }
    return navigator.clipboard
      .readText()
      .then(text => {
        if (!text.trim()) return { error: '剪贴板为空，请在这里粘贴。' }
        return { text }
      })
      .catch(error => {
        warn('readText', error)
        return { error: '未获准读取剪贴板，请在这里粘贴。' }
      })
  } catch (error) {
    warn('readText', error)
    return
  }
}

export function useVideoPaste(
  enabled: boolean,
  onPaste: (link: VideoInput) => void,
  onInvitation?: (value: string) => boolean,
) {
  const accept = useEffectEvent(onPaste)
  const offerInvitation = useEffectEvent((value: string) =>
    onInvitation?.(value),
  )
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
      if (offerInvitation(value)) {
        event.preventDefault()
        return
      }
      const link = pickerLink(value)
      if (!link.success) return
      event.preventDefault()
      accept(link)
    }
    document.addEventListener('paste', paste)
    return () => document.removeEventListener('paste', paste)
  }, [enabled])
}
