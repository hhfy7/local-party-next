import { useEffect, useState } from 'react'
import type {
  Dashboard,
  HistoryPage,
  SettingsSnapshot,
} from '@local-party/shared'
import { request, RequestError } from './api'

type Snapshot = {
  path: string
  at: number
  data: Dashboard | HistoryPage | SettingsSnapshot
}

export function useAdminSnapshot(path: string) {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [login, setLogin] = useState(false)
  const [error, setError] = useState('')
  const [resuming, setResuming] = useState(false)
  const [refreshCount, reload] = useState(0)
  const refresh = () => reload(n => n + 1)
  const onLogin = () => setLogin(false)
  const expired = () => {
    setLogin(true)
    setSnapshot(undefined)
    setError('')
  }
  const logout = async () => {
    try {
      await request('logout', {})
    } catch (err) {
      if (!(err instanceof RequestError && err.status === 401)) {
        setError('退出失败，请检查连接后重试')
        return
      }
    }
    expired()
  }

  useEffect(() => {
    if (login) return
    const settings = path === 'settings'
    // Finished sessions are immutable. Retain only this selection until the
    // user changes page, refreshes explicitly or loses access.
    let detail: HistoryPage | undefined
    let timer: number | undefined
    let controller: AbortController | undefined
    const stop = () => {
      window.clearTimeout(timer)
      controller?.abort()
    }
    const load = async () => {
      stop()
      if (document.hidden && !settings) return
      controller = new AbortController()
      const { signal } = controller
      try {
        let data = await request<Dashboard | HistoryPage | SettingsSnapshot>(
          detail ? path + '&summaryOnly=1' : path,
          undefined,
          signal,
        )
        if (signal.aborted) return
        if ('rows' in data) {
          if (
            detail &&
            data.selected &&
            data.selected.sessionId === detail.selected?.sessionId
          ) {
            data = {
              ...detail,
              rows: data.rows,
              more: data.more,
              selected: data.selected,
              operations: data.operations,
            }
          }
          detail =
            data.selected &&
            data.playback &&
            data.operations.every(op => op.result !== 'pending')
              ? data
              : undefined
        }
        setSnapshot({ path, data, at: Date.now() })
        setResuming(false)
        setError('')
      } catch (err) {
        if (signal.aborted) return
        if (err instanceof RequestError && err.status === 401) {
          expired()
          return
        }
        setError(err instanceof RequestError ? err.message : '无法连接管理服务')
      }
      if (!settings) timer = window.setTimeout(load, 5000)
    }
    void load()
    // Never seed a new draft from a previous visit or a superseded revision.
    if (settings)
      return () => {
        stop()
        setSnapshot(undefined)
      }
    const visibility = () => {
      setResuming(true)
      void load()
    }
    document.addEventListener('visibilitychange', visibility)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [path, refreshCount, login])
  return { snapshot, login, error, resuming, refresh, logout, onLogin, expired }
}
