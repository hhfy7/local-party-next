import { useState } from 'react'
import { ChoiceMenu } from '@/components/ui/Choices'
import {
  historyPageSize,
  problems,
  type HistoryPage,
} from '@local-party/shared/admin'
import { Button, StatusBadge } from '@/components/ui/CinemaUI'
import { labels, date } from './labels'
import { diagnosticNumber, selectSession } from './historyQuery'

export function HistoryList({
  page,
  params,
  change,
  select,
}: {
  page: HistoryPage
  params: URLSearchParams
  change: (params: URLSearchParams) => void
  select: (id: string, row: HTMLButtonElement) => void
}) {
  const selected = params.get('selected')
  const offset = Number(params.get('offset') || 0)
  const search =
    params.get('sessionId') ?? diagnosticNumber(params.get('query') ?? '')
  const key = ['from', 'to', 'sessionId', 'query', 'problem']
    .map(k => params.get(k))
    .join('/')
  const turn = (amount: number) => {
    const next = selectSession(params, '')
    next.set('offset', String(Math.max(0, offset + amount)))
    change(next)
  }
  return (
    <>
      <HistoryFilters key={key} params={params} change={change} />
      {page.rows.map(row => (
        <button
          key={row.sessionId}
          className="adm-row"
          aria-pressed={selected === row.sessionId}
          onClick={event => select(row.sessionId, event.currentTarget)}
        >
          <span className="adm-between">
            <b>
              {row.roomName && (
                <>
                  {row.roomName} · {row.roomCode}
                  <br />
                </>
              )}
              {date(row.started)}
            </b>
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
          <button
            className="adm-row"
            onClick={event => select(search, event.currentTarget)}
          >
            仅有关房操作 · {search}
          </button>
        ) : (
          <p className="adm-empty">未找到已结束的场次</p>
        ))}
      {(offset > 0 || page.more) && (
        <div className="adm-section adm-between">
          <Button
            disabled={!offset}
            onClick={() => turn(-historyPageSize.rooms)}
          >
            上一页
          </Button>
          <Button
            disabled={!page.more}
            onClick={() => turn(historyPageSize.rooms)}
          >
            下一页
          </Button>
        </div>
      )}
    </>
  )
}

function HistoryFilters({
  params,
  change,
}: {
  params: URLSearchParams
  change: (params: URLSearchParams) => void
}) {
  const [problem, setProblem] = useState(params.get('problem') ?? '')
  return (
    <form
      className="adm-filter"
      onReset={() => setProblem('')}
      onSubmit={event => {
        event.preventDefault()
        const next = new URLSearchParams({ view: 'history' })
        for (const [key, value] of new FormData(event.currentTarget)) {
          const input = String(value).trim()
          if (input)
            next.set(
              key,
              key === 'query' ? (diagnosticNumber(input) ?? input) : input,
            )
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
        name="query"
        maxLength={64}
        aria-label="搜索历史房间"
        placeholder="房号、房间名、昵称、场次或任务编号"
        onPaste={e => {
          const number = diagnosticNumber(e.clipboardData.getData('text'))
          if (number) {
            e.preventDefault()
            e.currentTarget.value = number
          }
        }}
        defaultValue={params.get('query') ?? params.get('sessionId') ?? ''}
        className="cinema-field col-span-2"
        type="search"
      />
      <input type="hidden" name="problem" value={problem} />
      <ChoiceMenu
        label="异常类型"
        value={problem}
        onChange={setProblem}
        options={[
          { value: '', label: '全部异常类型' },
          ...problems.map(p => ({ value: p, label: labels[p] })),
        ]}
      />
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
  )
}
