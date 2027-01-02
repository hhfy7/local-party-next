import { ChoiceMenu } from '@/components/ui/Choices'
import { useLayoutEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import type { LiveRoom } from '@local-party/shared'
import { BackIcon } from '@/components/icons'
import { Brand, Button, StatusBadge } from '@/components/ui/CinemaUI'
import { Appearance } from '@/components/ui/Appearance'
import { useDarkTheme } from '@/components/ui/theme'
import day from '@/assets/stills/day.webp'
import night from '@/assets/stills/night.webp'
import { PlatformSummary } from './PlaybackQuality'
import { HistoryDetails, RoomDetails } from './Details'
import { RoomSearch, type Search } from './RoomSearch'
import { SystemSettings } from './SystemSettings'
import { HistoryList } from './HistoryList'
import { diagnosticNumber, historyPath, selectSession } from './historyQuery'
import { useAdminSnapshot } from './useAdminSnapshot'
import { request, RequestError } from './api'
import { attention, labels, stage, readiness, presence } from './labels'
import './admin.css'

function Login({ success }: { success: () => void }) {
  const dark = useDarkTheme()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  if (!window.isSecureContext)
    return (
      <p role="alert" className="adm-notice">
        请使用 HTTPS 或本机 localhost 打开管理页。
      </p>
    )
  return (
    <div className="adm-center">
      <form
        className="adm-login"
        onSubmit={async e => {
          e.preventDefault()
          const form = e.currentTarget
          setBusy(true)
          try {
            await request('login', {
              password: new FormData(form).get('password'),
            })
            success()
          } catch (err) {
            setError(
              err instanceof RequestError ? err.message : '无法连接管理服务',
            )
            form.reset()
          } finally {
            setBusy(false)
          }
        }}
      >
        <img src={dark ? night : day} alt="" />
        <div>
          <h1>放映室管理</h1>
          <label>
            管理口令
            <input
              className="cinema-field mt-2"
              type="text"
              name="password"
              required
              maxLength={256}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="输入管理口令"
            />
          </label>
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <Button variant="primary" disabled={busy} type="submit">
            {busy ? '正在登录…' : '登录'}
          </Button>
        </div>
      </form>
    </div>
  )
}

type Select = (id: string, row?: HTMLButtonElement) => void
function LiveList({
  query,
  setQuery,
  searchHistory,
  rooms,
  selected,
  select,
}: {
  query: Search
  setQuery: (value: Search) => void
  searchHistory: (number: string) => void
  rooms: LiveRoom[]
  selected: string
  select: Select
}) {
  const [source, setSource] = useState('')
  const q = query.value.trim()
  const number = diagnosticNumber(q)
  const matching = rooms.filter(r => {
    if (query.invalid) return false
    if (query.session) return r.sessionId === q
    return (
      !q ||
      r.code === q.toUpperCase() ||
      r.name.includes(q) ||
      (number &&
        (r.sessionId === number ||
          r.roomLogRef === number ||
          [...r.tasks, ...(r.recentTasks ?? [])].some(
            t => t.taskId === number || t.transferLogRef === number,
          ))) ||
      r.members.some(m => m.name.includes(q))
    )
  })
  const active = matching.filter(
    r =>
      r.stage !== 'empty' &&
      (!source || (r.playback?.source ?? 'lobby') === source),
  )
  const empty = source ? [] : matching.filter(r => r.stage === 'empty')
  const render = (room: LiveRoom) => {
    const issue = attention(room)[0]
    return (
      <button
        key={room.sessionId}
        className="adm-row"
        aria-pressed={selected === room.sessionId}
        onClick={event => select(room.sessionId, event.currentTarget)}
      >
        <span className="adm-between">
          <b>{room.name}</b>
          <StatusBadge tone={room.attention ? 'attention' : 'neutral'}>
            {stage(room)}
          </StatusBadge>
        </span>
        <span className="adm-meta">
          {room.code} · {presence(room)} · 房主{' '}
          {room.members.find(m => m.host)?.name ?? '离线'}
          {room.playback && ' · ' + labels[room.playback.source]}
          {room.playback && room.online > 0 && ' · ' + readiness(room)}
          {room.tasks.length ? ' · ' + room.tasks.length + ' 笔分享' : ''}
        </span>
        {room.missing && <span className="adm-meta">反馈已过期</span>}
        {room.recentTasks?.[0]?.status === 'failed' && (
          <span className="adm-meta">
            最近分享失败 · {room.recentTasks[0].receiverName}
          </span>
        )}
        {issue && <span className="text-attention block text-sm">{issue}</span>}
      </button>
    )
  }
  return (
    <>
      <div className="adm-between adm-source-filter">
        <h3>房间列表</h3>
        <ChoiceMenu
          label="影片来源"
          value={source}
          options={[
            { value: '', label: '全部来源' },
            { value: 'youtube', label: 'YouTube' },
            { value: 'bilibili', label: '哔哩哔哩' },
            { value: 'file', label: '本地文件' },
            { value: 'lobby', label: '候场' },
          ]}
          onChange={next => {
            if (next === source) return
            setSource(next)
            if (selected) select('')
          }}
        />
      </div>
      <div className="px-4 py-2">
        <RoomSearch
          search={query}
          change={value => {
            setQuery(value)
            if (selected) select('')
          }}
        />
      </div>
      {number && !matching.length && (
        <Button variant="quiet" onClick={() => searchHistory(number)}>
          按此编号查房间记录
        </Button>
      )}
      {!query.invalid && !active.length && (
        <p className="adm-empty">
          {source || q ? '暂无匹配房间' : '当前无人观影'}
        </p>
      )}
      {active.map(render)}
      {!!empty.length && (
        <>
          <h3 className="adm-section text-muted">等待回收 · {empty.length}</h3>
          {empty.map(render)}
        </>
      )}
    </>
  )
}

function Stats({ rooms }: { rooms: LiveRoom[] }) {
  const active = rooms.filter(r => r.stage !== 'empty')
  return (
    <dl className="adm-stats">
      <div>
        <dt>活跃房间</dt>
        <dd>{active.length}</dd>
      </div>
      <div>
        <dt>房内在线</dt>
        <dd>{rooms.reduce((sum, r) => sum + r.online, 0)}</dd>
      </div>
      <div>
        <dt>在线点播</dt>
        <dd>
          {
            active.filter(r => r.playback && r.playback.source !== 'file')
              .length
          }
        </dd>
      </div>
      <div>
        <dt>P2P 任务</dt>
        <dd>{rooms.reduce((sum, r) => sum + r.tasks.length, 0)}</dd>
      </div>
      <div className={active.some(r => r.attention) ? 'text-attention' : ''}>
        <dt>需关注房间</dt>
        <dd>{active.filter(r => r.attention).length}</dd>
      </div>
    </dl>
  )
}

export default function AdminPage() {
  const [params, setParams] = useSearchParams()
  const settings = params.get('view') === 'settings'
  const history = params.get('view') === 'history'
  const id = params.get('selected') ?? ''
  const [query, setQuery] = useState<Search>({ value: '' })
  const number = diagnosticNumber(query.value)
  const path = settings
    ? 'settings'
    : history
      ? historyPath(params)
      : number
        ? 'live?number=' + number
        : 'live'
  const {
    snapshot,
    login,
    error,
    resuming,
    refresh,
    logout,
    onLogin,
    expired,
  } = useAdminSnapshot(path)
  const current = snapshot?.path === path
  const data = snapshot?.data
  const board = !settings && !history && data && 'rooms' in data ? data : null
  const page = history && data && 'rows' in data ? data : null
  const room = board?.rooms.find(r => r.sessionId === id)
  const origin = useRef<HTMLButtonElement | null>(null)
  const back = useRef<HTMLButtonElement>(null)
  const select: Select = (selected, row) => {
    if (row) origin.current = row
    setParams(selectSession(params, selected), { replace: !!id })
  }
  // Only the single-column view hides the opener. Polls and paging leave
  // focus alone, including while an administrator is typing a query.
  useLayoutEffect(() => {
    if (!origin.current) return
    if (back.current?.getClientRects().length) {
      const target = id ? back.current : origin.current
      target.focus({ preventScroll: true })
    }
    if (!id) origin.current = null
  }, [id])
  return (
    <main className="adm" data-detail={Boolean(id)}>
      <header className="adm-between">
        <Brand />
        <div className="flex items-center gap-2">
          <a
            className="text-action text-muted flex min-h-11 items-center gap-1 text-sm whitespace-nowrap"
            href={import.meta.env.BASE_URL}
          >
            <BackIcon className="h-4 w-4" />
            返回首页
          </a>
          <Appearance />
          {snapshot && (
            <Button variant="quiet" onClick={logout}>
              退出
            </Button>
          )}
        </div>
      </header>
      {login ? (
        <Login success={onLogin} />
      ) : (
        <>
          <div className="adm-between adm-nav">
            <nav className="tab-strip" aria-label="放映室管理">
              <button
                aria-pressed={!settings && !history}
                onClick={() => setParams({})}
              >
                实时看板
              </button>
              <button
                aria-pressed={history}
                onClick={() => setParams({ view: 'history' })}
              >
                房间记录
              </button>
              <button
                aria-pressed={settings}
                onClick={() => setParams({ view: 'settings' })}
              >
                系统设置
              </button>
            </nav>
            {!settings && (
              <div className="flex items-center gap-2">
                {snapshot && (
                  <small>
                    更新于{' '}
                    {new Date(snapshot.at).toLocaleTimeString('zh-CN', {
                      hour12: false,
                    })}
                  </small>
                )}
                <Button variant="quiet" onClick={refresh}>
                  刷新
                </Button>
              </div>
            )}
          </div>
          {error && (
            <p role="alert" className="adm-notice">
              {error}
              {!snapshot && '。请检查服务连接和管理口令配置。'}
              {settings && <Button onClick={refresh}>重新读取</Button>}
            </p>
          )}
          {board && !board.writable && (
            <p role="alert" className="adm-notice">
              记录暂时无法写入，已暂停建房和强制关房。现有房间可继续观影。
            </p>
          )}
          {!settings && resuming && !error && (
            <p className="adm-notice">正在重新核对房间状态…</p>
          )}
          {board && <Stats rooms={board.rooms} />}
          {settings && current && data && 'values' in data ? (
            <SystemSettings initial={data} expired={expired} reload={refresh} />
          ) : board || page ? (
            <div className="adm-layout">
              <aside aria-label={history ? '场次列表' : '房间列表'}>
                {board && (
                  <PlatformSummary
                    platform={board.platform}
                    rooms={board.rooms}
                  />
                )}
                {board && (
                  <LiveList
                    rooms={board.rooms}
                    selected={id}
                    select={select}
                    query={query}
                    setQuery={setQuery}
                    searchHistory={value =>
                      setParams({
                        view: 'history',
                        [query.session ? 'sessionId' : 'query']: value,
                      })
                    }
                  />
                )}
                {page && (
                  <HistoryList
                    page={page}
                    params={params}
                    change={setParams}
                    select={select}
                  />
                )}
              </aside>
              <article key={id}>
                <button
                  ref={back}
                  className="text-action adm-back"
                  onClick={() => select('')}
                >
                  ← 返回列表
                </button>
                {!id ? (
                  <div className="adm-center adm-empty">
                    选择{history ? '场次查看记录' : '房间查看详情'}
                  </div>
                ) : !current && (error || page?.selected?.sessionId !== id) ? (
                  <p className="adm-empty">
                    {error ? '暂时无法读取详情' : '正在读取…'}
                  </p>
                ) : page ? (
                  <HistoryDetails page={page} loading={!current} />
                ) : room && board ? (
                  <RoomDetails
                    room={room}
                    number={number}
                    at={board.at}
                    disabled={resuming || !!error || !board.writable}
                    refresh={refresh}
                    done={selected =>
                      setParams(
                        { view: 'history', selected },
                        { replace: true },
                      )
                    }
                  />
                ) : (
                  <p className="adm-empty">
                    本场已结束{' '}
                    <Button
                      onClick={() =>
                        setParams({ view: 'history', selected: id })
                      }
                    >
                      查看记录
                    </Button>
                  </p>
                )}
              </article>
            </div>
          ) : (
            !error && <p className="adm-empty">正在读取…</p>
          )}
        </>
      )}
    </main>
  )
}
