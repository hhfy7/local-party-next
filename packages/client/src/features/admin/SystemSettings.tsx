import { useState } from 'react'
import {
  defaultSettings,
  settingRanges,
  validSettings,
  type SettingKey,
  type SettingsSnapshot,
} from '@local-party/shared/admin'
import { Button } from '@/components/ui/CinemaUI'
import { request, RequestError } from './api'

type Field = [SettingKey, string, string, string]
const sections: { title: string; fields: Field[] }[] = [
  {
    title: '房间与邀请',
    fields: [
      [
        'hostRecoverySeconds',
        '房主离线保护',
        '秒',
        '断线或返回首页后保留房主席位。主动离开立即移交。',
      ],
      [
        'emptyRoomMinutes',
        '空房间保留',
        '分钟',
        '从最后一人离开起算，包含房主保护时间，也用于重启恢复。',
      ],
      [
        'inviteMinutes',
        '免密邀请有效期',
        '分钟',
        '仅限密码房。普通链接在本场放映结束前有效。',
      ],
    ],
  },
  {
    title: '安全与风控',
    fields: [
      [
        'createsPerMinute',
        '同 IP 建房上限',
        '次/分',
        '同一网络出口在全站共享额度。',
      ],
      [
        'joinsPerMinute',
        '同 IP 入房上限',
        '次/分',
        '全站累计。凭本人有效身份回房不计入。',
      ],
      [
        'failuresPerMinute',
        '同 IP 密码错误上限',
        '次/分',
        '按场次累计，包含无效的免密邀请。',
      ],
      [
        'cooldownSeconds',
        '密码错误冷却',
        '秒',
        '达到上限后暂停密码尝试，重试不延长时间。',
      ],
      [
        'banIpMinutes',
        '移除后同 IP 禁入',
        '分钟',
        '仅限制本场新成员。填 0 关闭此项。',
      ],
      [
        'banNameMinutes',
        '移除后同昵称禁入',
        '分钟',
        '填 0 关闭此项。被移除的浏览器身份始终无法回到本场。',
      ],
    ],
  },
]

export function SystemSettings({
  initial,
  expired,
  reload,
}: {
  initial: SettingsSnapshot
  expired: () => void
  reload: () => void
}) {
  const [saved, setSaved] = useState(initial)
  const [draft, setDraft] = useState<Partial<Record<SettingKey, string>>>({})
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState<{
    title: string
    text: string
    error?: boolean
    conflict?: boolean
  }>()
  return (
    <div className="adm-settings">
      {sections.map(({ title, fields }) => {
        const values = { ...saved.values }
        for (const [key] of fields)
          if (draft[key] !== undefined)
            values[key] = draft[key] === '' ? NaN : Number(draft[key])
        const changed = fields.some(
          ([key]) => values[key] !== saved.values[key],
        )
        const invalid = fields.find(([key]) => {
          const [min, max] = settingRanges[key]
          const value = values[key]
          return !Number.isSafeInteger(value) || value < min || value > max
        })
        const error = invalid
          ? invalid[1] +
            '需填写 ' +
            settingRanges[invalid[0]].join('–') +
            ' 之间的整数'
          : !validSettings(values)
            ? '房主保护时长不能超过空房间保留时长'
            : ''
        const update = (patch: typeof draft) => {
          setDraft(current => ({ ...current, ...patch }))
          if (notice?.title === title && !notice.conflict) setNotice(undefined)
        }
        return (
          <form
            key={title}
            aria-label={title}
            onSubmit={async e => {
              e.preventDefault()
              if (busy || !changed || error || notice?.conflict) return
              setBusy(title)
              setNotice(undefined)
              try {
                const next = await request<SettingsSnapshot>('settings', {
                  revision: saved.revision,
                  values,
                })
                setSaved(next)
                setDraft(current => {
                  const rest = { ...current }
                  for (const [key] of fields) delete rest[key]
                  return rest
                })
                setNotice({
                  title,
                  text: '已保存，新操作生效，已有倒计时保持不变。',
                })
              } catch (err) {
                if (err instanceof RequestError && err.status === 401)
                  return expired()
                const conflict =
                  err instanceof RequestError && err.status === 409
                setNotice({
                  title,
                  error: true,
                  conflict,
                  text: conflict
                    ? '设置已更新，请重新读取后再修改。'
                    : '未能确认保存结果，请检查连接后重试。',
                })
              } finally {
                setBusy('')
              }
            }}
          >
            <h3>{title}</h3>
            {fields.map(([key, label, unit, hint]) => {
              const [min, max] = settingRanges[key]
              return (
                <label key={key}>
                  <span>
                    {label}
                    <small id={key + '-hint'}>{hint}</small>
                  </span>
                  <input
                    type="number"
                    inputMode="numeric"
                    className="cinema-field"
                    required
                    min={min}
                    max={max}
                    aria-label={label}
                    aria-describedby={key + '-hint ' + key + '-unit'}
                    aria-invalid={invalid?.[0] === key}
                    value={draft[key] ?? saved.values[key]}
                    disabled={!!busy}
                    onChange={e => update({ [key]: e.target.value })}
                  />
                  <span id={key + '-unit'}>{unit}</span>
                </label>
              )
            })}
            {error && (
              <p role="alert" className="text-danger">
                {error}
              </p>
            )}
            {notice?.title === title && (
              <p
                role={notice.error ? 'alert' : 'status'}
                className={notice.error ? 'text-danger' : 'text-muted'}
              >
                {notice.text}
                {notice.conflict && (
                  <Button type="button" onClick={reload}>
                    放弃修改并重新读取
                  </Button>
                )}
              </p>
            )}
            <div className="adm-between">
              <Button
                type="button"
                variant="quiet"
                disabled={!!busy}
                onClick={() => {
                  const reset: typeof draft = {}
                  for (const [key] of fields)
                    reset[key] = String(defaultSettings[key])
                  update(reset)
                  if (!notice?.conflict)
                    setNotice({ title, text: '已填入默认值，保存后生效。' })
                }}
              >
                恢复默认值
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={!!busy || !!error || !changed || notice?.conflict}
              >
                {busy === title ? '保存中…' : '保存'}
              </Button>
            </div>
          </form>
        )
      })}
    </div>
  )
}
