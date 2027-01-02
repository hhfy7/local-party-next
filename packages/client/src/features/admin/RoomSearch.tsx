import { adminSearchLimit } from '@local-party/shared/admin'
import { parseRoomInvitation } from '../room/roomLink'
import { diagnosticNumber } from './historyQuery'

export type Search = {
  value: string
  session?: boolean
  invalid?: boolean
}

function copiedSearch(text: string): Search | undefined {
  const number = diagnosticNumber(text)
  if (number) return { value: number }
  if (!/https?:\/\/|#token=|\/room\//i.test(text)) return undefined
  const invite = parseRoomInvitation(text.trim())
  if (invite) {
    const id = invite.instanceId
    if (id === undefined) return { value: invite.roomId }
    if (/^[a-f0-9]{20}$/i.test(id))
      return { value: id.toLowerCase(), session: true }
  }
  return { value: '', invalid: true }
}

export function RoomSearch({
  history = false,
  search,
  change,
}: {
  history?: boolean
  search: Search
  change: (search: Search) => void
}) {
  return (
    <>
      <input
        type="search"
        className="cinema-field col-span-2 w-full"
        aria-label={history ? '搜索历史房间' : '搜索实时房间'}
        aria-invalid={search.invalid}
        placeholder="房号、房间名、昵称或邀请链接"
        name={search.session ? 'sessionId' : 'query'}
        value={search.value}
        maxLength={adminSearchLimit}
        onPaste={event => {
          // Read before the browser truncates a long invitation or report.
          const next = copiedSearch(event.clipboardData.getData('text'))
          if (next) {
            event.preventDefault()
            change(next)
          }
        }}
        onChange={event => {
          const value = event.target.value
          change(copiedSearch(value) ?? { value })
        }}
      />
      {search.invalid && (
        <p className="text-attention col-span-2" role="alert">
          请重新复制完整的本站邀请链接，或输入房号
        </p>
      )}
    </>
  )
}
