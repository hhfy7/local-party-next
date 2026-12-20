import type { useFileHandler } from './useFileHandler'

type Notice = NonNullable<ReturnType<typeof useFileHandler>['notice']>

function describe(
  { attempt, checkedBytes }: Notice,
  title: string | undefined,
) {
  switch (attempt.stage) {
    case 'checking': {
      const { file } = attempt.candidate
      const progress = Math.floor((checkedBytes * 100) / file.size)
      return '正在验证新影片 ' + progress + '% · ' + file.name
    }
    case 'sending':
      return '正在等待房间确认影片'
    case 'unknown':
      return '房间影片尚待核对'
    case 'checkingRoom':
      return '正在核对房间影片'
    case 'retry':
      return (
        '房间仍是「' +
        title +
        '」，尚未换成「' +
        attempt.candidate.file.name +
        '」'
      )
  }
}

export function FilePublicationNotice({
  notice,
  authorized,
  title,
}: {
  notice: Notice
  authorized: boolean
  title: string | undefined
}) {
  const { attempt, dismiss, checkRoom, retry } = notice
  const text = authorized ? describe(notice, title) : '等待重新连接房间'
  return (
    <div
      role="status"
      data-source-picker
      className="bg-attention-soft text-body flex shrink-0 flex-wrap items-center gap-x-3 px-3 py-1 text-sm"
    >
      <span className="min-w-0 flex-auto truncate" title={text}>
        {text}
      </span>
      {authorized && attempt.stage === 'unknown' && (
        <button className="text-action min-h-11" onClick={checkRoom}>
          核对房间影片
        </button>
      )}
      {authorized && attempt.stage === 'checking' && (
        <button className="text-action min-h-11" onClick={dismiss}>
          取消验证
        </button>
      )}
      {authorized && attempt.stage === 'retry' && (
        <>
          <button className="min-h-11" onClick={dismiss}>
            放弃换片
          </button>
          <button className="text-action min-h-11" onClick={retry}>
            重新确认换片
          </button>
        </>
      )}
    </div>
  )
}
