import { useEffect, useState } from 'react'
import type { Dashboard, HistoryPage } from '@local-party/shared'
import { request, RequestError } from './api'

type Snapshot = { path: string; at: number; data: Dashboard | HistoryPage }

export function useAdminSnapshot(path: string) {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [login, setLogin] = useState(false)
  const [error, setError] = useState('')
  const [resuming, setResuming] = useState(false)
  const [refreshCount, reload] = useState(0)
  const refresh = () => reload(n => n + 1)
  const onLogin = () => setLogin(false)
  const logout = async () => {
    try {
      await request('logout', {})
    } catch (err) {
      if (!(err instanceof RequestError && err.status === 401)) {
        setError('退出失败，请检查连接后重试')
        return
      }
    }
    setLogin(true)
    setSnapshot(undefined)
    setError('')
  }

  useEffect(() => {
    if (login) return
    let timer: number | undefined
    let controller: AbortController | undefined
    const stop = () => {
      window.clearTimeout(timer)
      controller?.abort()
    }
    const load = async () => {
      stop()
      if (document.hidden) return
      controller = new AbortController()
      const { signal } = controller
      try {
        const data = await request<Dashboard | HistoryPage>(
          path,
          undefined,
          signal,
        )
        if (signal.aborted) return
        setSnapshot({ path, data, at: Date.now() })
        setResuming(false)
        setError('')
      } catch (err) {
        if (signal.aborted) return
        if (err instanceof RequestError && err.status === 401) {
          setSnapshot(undefined)
          setLogin(true)
          setError('')
          return
        }
        setError(err instanceof RequestError ? err.message : '无法连接管理服务')
      }
      timer = window.setTimeout(load, 5000)
    }
    void load()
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
  return { snapshot, login, error, resuming, refresh, logout, onLogin }
}
