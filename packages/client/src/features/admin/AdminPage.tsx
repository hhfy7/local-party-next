import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import {
  problems,
  type Dashboard,
  type HistoryPage,
  type LiveRoom,
} from '@local-party/shared'
import { Brand, Button, StatusBadge } from '@/components/ui/CinemaUI'
import { Appearance } from '@/features/room/Appearance'
import still from '@/assets/stills/afterglow.webp'
import { PlatformSummary } from './PlaybackQuality'
import { HistoryDetails, RoomDetails } from './Details'
import { request, RequestError } from './api'
import { attention, labels, stage, date, readiness } from './labels'
import './admin.css'

function Login({ success }: { success: () => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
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
        <img src={still} alt="" />
        <div>
          <h1>放映室管理</h1>
          <label>
            管理口令
            <input
              className="cinema-field mt-2"
              type="password"
              name="password"
              required
              maxLength={256}
              autoComplete="current-password"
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

type Select = (id: string) => void
function LiveList({
  rooms,
  selected,
  select,
}: {
  rooms: LiveRoom[]
  selected: string
  select: Select
}) {
  const [source, setSource] = useState('')
  const active = rooms.filter(
    r =>
      r.stage !== 'empty' &&
      (!source || (r.playback?.source ?? 'lobby') === source),
  )
  const empty = source ? [] : rooms.filter(r => r.stage === 'empty')
  const render = (room: LiveRoom) => {
    const issue = attention(room)[0]
    return (
      <button
        key={room.sessionId}
        className="adm-row"
        aria-pressed={selected === room.sessionId}
        onClick={() => select(room.sessionId)}
      >
        <span className="adm-between">
          <b>{room.name}</b>
          <StatusBadge tone={room.attention ? 'attention' : 'neutral'}>
            {stage(room)}
          </StatusBadge>
        </span>
        <span className="adm-meta">
          {room.code} · {room.members.length} 人在线
          {room.playback && ' · ' + labels[room.playback.source]}
          {room.playback && room.members.length > 0 && ' · ' + readiness(room)}
          {room.tasks.length ? ' · ' + room.tasks.length + ' 笔分享' : ''}
        </span>
        {issue && <span className="text-attention block text-sm">{issue}</span>}
      </button>
    )
  }
  return (
    <>
      <div className="adm-between adm-source-filter">
        <h3>房间列表</h3>
        <select
          className="cinema-field"
          aria-label="影片来源"
          value={source}
          onChange={e => {
            setSource(e.target.value)
            if (selected) select('')
          }}
        >
          <option value="">全部来源</option>
          <option value="bilibili">哔哩哔哩</option>
          <option value="file">本地文件</option>
          <option value="lobby">候场</option>
        </select>
      </div>
      {!active.length && (
        <p className="adm-empty">{source ? '暂无匹配房间' : '当前无人观影'}</p>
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
        <dd>{rooms.reduce((sum, r) => sum + r.members.length, 0)}</dd>
      </div>
      <div>
        <dt>在线点播</dt>
        <dd>{active.filter(r => r.playback?.source === 'bilibili').length}</dd>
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

function HistoryList({
  page,
  params,
  change,
  select,
}: {
  page: HistoryPage
  params: URLSearchParams
  change: (params: URLSearchParams) => void
  select: Select
}) {
  const selected = params.get('selected')
  const offset = Number(params.get('offset') || 0)
  const search = params.get('sessionId')
  const key = ['from', 'to', 'sessionId', 'problem']
    .map(k => params.get(k))
    .join('/')
  const turn = (amount: number) => {
    const next = new URLSearchParams(params)
    next.delete('selected')
    next.set('offset', String(offset + amount))
    change(next)
  }
  return (
    <>
      <form
        className="adm-filter"
        key={key}
        onSubmit={event => {
          event.preventDefault()
          const next = new URLSearchParams({ view: 'history' })
          for (const [key, value] of new FormData(event.currentTarget)) {
            const input = String(value).trim()
            if (input) next.set(key, input)
          }
          change(next)
        }}
      >
        <label>
          结束日期从
          <input
            name="from"
            className="cinema-field"
            type="date"
            defaultValue={params.get('from') ?? ''}
          />
        </label>
        <label>
          到
          <input
            name="to"
            className="cinema-field"
            type="date"
            defaultValue={params.get('to') ?? ''}
          />
        </label>
        <input
          className="cinema-field col-span-2"
          name="sessionId"
          placeholder="场次编号"
          aria-label="场次编号"
          pattern="[0-9a-f]{20}"
          title="请输入完整的 20 位场次编号"
          defaultValue={search ?? ''}
        />
        <select
          name="problem"
          aria-label="异常类型"
          className="cinema-field"
          defaultValue={params.get('problem') ?? ''}
        >
          <option value="">全部异常类型</option>
          {problems.map(p => (
            <option key={p} value={p}>
              {labels[p]}
            </option>
          ))}
        </select>
        <div className="flex justify-end">
          <Button
            type="reset"
            variant="quiet"
            onClick={() => change(new URLSearchParams({ view: 'history' }))}
          >
            重置
          </Button>
          <Button variant="primary" type="submit">
            查询
          </Button>
        </div>
      </form>
      {page.rows.map(row => (
        <button
          key={row.sessionId}
          className="adm-row"
          aria-pressed={selected === row.sessionId}
          onClick={() => select(row.sessionId)}
        >
          <span className="adm-between">
            <b>{date(row.started)}</b>
            <StatusBadge>{row.reason && labels[row.reason]}</StatusBadge>
          </span>
          <span className="adm-meta">
            {row.ended ? '结束于 ' + date(row.ended) : '实际结束时间未知'} ·
            峰值 {row.peak} 人
          </span>
          <span className="adm-meta">
            {row.sources.length
              ? row.sources.map(source => labels[source]).join('、')
              : row.selections
                ? '来源未记录'
                : '未记录选片'}
            {row.total > 0 && ' · 分享完成 ' + row.completed + '/' + row.total}
            {row.loadFailures > 0 &&
              ' · 首帧恢复 ' +
                row.loadRecovered +
                '/' +
                row.loadFailures +
                ' 次'}
            {row.sourceFailures > 0 &&
              ' · 片源请求失败 ' + row.sourceFailures + ' 次'}
          </span>
          <span className="adm-meta">{row.sessionId}</span>
          {!!row.problems.length && (
            <span className="text-attention text-sm">
              {row.problems.map(p => labels[p]).join(' · ')}
            </span>
          )}
        </button>
      ))}
      {!page.rows.length &&
        (search &&
        !page.selected &&
        page.operations.some(o => o.sessionId === search) ? (
          <button className="adm-row" onClick={() => select(search)}>
            仅有关房操作 · {search}
          </button>
        ) : (
          <p className="adm-empty">未找到已结束的场次</p>
        ))}
      {(offset > 0 || page.more) && (
        <div className="adm-section adm-between">
          <Button disabled={!offset} onClick={() => turn(-50)}>
            上一页
          </Button>
          <Button disabled={!page.more} onClick={() => turn(50)}>
            下一页
          </Button>
        </div>
      )}
    </>
  )
}

function historyPath(params: URLSearchParams) {
  const query = new URLSearchParams(params)
  query.delete('view')
  for (const field of ['from', 'to']) {
    const date = query.get(field)
    if (!date) continue
    const local = new Date(date + 'T00:00:00')
    if (field === 'to') local.setDate(local.getDate() + 1)
    query.set(field, String(local.getTime()))
  }
  return 'history?' + query
}

type Snapshot = { path: string; at: number; data: Dashboard | HistoryPage }
export default function AdminPage() {
  const [params, setParams] = useSearchParams()
  const history = params.get('view') === 'history'
  const id = params.get('selected') ?? ''
  const path = history ? historyPath(params) : 'live'
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [login, setLogin] = useState(false)
  const [error, setError] = useState('')
  const [resuming, setResuming] = useState(false)
  const [refreshCount, reload] = useState(0)
  const refresh = () => reload(n => n + 1)
  const current = snapshot?.path === path
  const data = snapshot?.data
  const board = !history && data && 'rooms' in data ? data : null
  const page = history && data && 'rows' in data ? data : null
  const room = board?.rooms.find(r => r.sessionId === id)
  const select: Select = selected => {
    const next = new URLSearchParams(params)
    if (selected) next.set('selected', selected)
    else next.delete('selected')
    setParams(next, { replace: !!id })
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
  return (
    <main className="adm" data-detail={Boolean(id)}>
      <header className="adm-between">
        <Brand />
        <div className="flex items-center gap-2">
          <Appearance showScenes={false} />
          {snapshot && (
            <Button
              variant="quiet"
              onClick={async () => {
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
              }}
            >
              退出
            </Button>
          )}
        </div>
      </header>
      {login ? (
        <Login success={() => setLogin(false)} />
      ) : (
        <>
          <div className="adm-between adm-nav">
            <nav aria-label="放映室管理">
              <button aria-pressed={!history} onClick={() => setParams({})}>
                实时看板
              </button>
              <button
                aria-pressed={history}
                onClick={() => setParams({ view: 'history' })}
              >
                房间记录
              </button>
            </nav>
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
          </div>
          {error && (
            <p role="alert" className="adm-notice">
              {error}
              {!snapshot && '。请检查服务连接和管理口令配置。'}
            </p>
          )}
          {board && !board.writable && (
            <p role="alert" className="adm-notice">
              记录暂时无法写入，已暂停建房和强制关房。现有房间可继续观影。
            </p>
          )}
          {resuming && !error && (
            <p className="adm-notice">正在重新核对房间状态…</p>
          )}
          {board && <Stats rooms={board.rooms} />}
          {board || page ? (
            <div className="adm-layout">
              <aside aria-label={history ? '场次列表' : '房间列表'}>
                {board && <PlatformSummary platform={board.platform} />}
                {board && (
                  <LiveList rooms={board.rooms} selected={id} select={select} />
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
                <button className="adm-back" onClick={() => select('')}>
                  ← 返回列表
                </button>
                {!id ? (
                  <div className="adm-center adm-empty">
                    选择{history ? '场次查看记录' : '房间查看详情'}
                  </div>
                ) : !current ? (
                  <p className="adm-empty">
                    {error ? '暂时无法读取详情' : '正在读取…'}
                  </p>
                ) : page ? (
                  <HistoryDetails page={page} />
                ) : room && board ? (
                  <RoomDetails
                    room={room}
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
