import { useRef, useState } from 'react'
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
        '断线或回首页保留，主动离开即移交',
      ],
      [
        'emptyRoomMinutes',
        '空房间保留',
        '分钟',
        '最后一人离开起算，含房主保护期',
      ],
      [
        'inviteMinutes',
        '免密邀请有效期',
        '分钟',
        '仅限密码房，普通链接随本场结束失效',
      ],
    ],
  },
  {
    title: '安全与风控',
    fields: [
      ['createsPerMinute', '同 IP 建房上限', '次/分', '同一网络出口全站共享'],
      [
        'joinsPerMinute',
        '同 IP 入房上限',
        '次/分',
        '全站累计，凭本人身份回房不计入',
      ],
      [
        'failuresPerMinute',
        '同 IP 密码错误上限',
        '次/分',
        '按场次累计，含无效免密邀请',
      ],
      ['cooldownSeconds', '密码错误冷却', '秒', '达到上限后暂停，重试不延长'],
      ['banIpMinutes', '移除后同 IP 禁入', '分钟', '仅限本场新成员，填 0 关闭'],
      [
        'banNameMinutes',
        '移除后同昵称禁入',
        '分钟',
        '填 0 关闭，原浏览器身份仍禁入本场',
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
        const errors = new Map<SettingKey, string>()
        for (const [key] of fields) {
          const raw = draft[key]
          if (raw === undefined) continue
          const n = /^[0-9]+$/.test(raw) ? Number(raw) : NaN
          const [min, max] = settingRanges[key]
          if (!Number.isSafeInteger(n) || n < min || n > max)
            errors.set(key, `请输入 ${min}–${max} 之间的整数`)
          values[key] = n
        }
        const changed = fields.some(
          ([key]) => values[key] !== saved.values[key],
        )
        const valid = validSettings(values)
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
              if (busy || !changed || !valid || notice?.conflict) return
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
            {fields.map(field => {
              const [key] = field
              return (
                <SettingField
                  key={key}
                  field={field}
                  value={draft[key] ?? saved.values[key]}
                  error={errors.get(key)}
                  disabled={!!busy}
                  onChange={value => update({ [key]: value })}
                />
              )
            })}
            {!valid && errors.size === 0 && (
              <p role="alert" className="text-danger">
                房主保护时长不能超过空房间保留时长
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
                disabled={!!busy || !valid || !changed || notice?.conflict}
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

function SettingField({
  field: [key, label, unit, hint],
  value,
  error,
  disabled,
  onChange,
}: {
  field: Field
  value: number | string
  error: string | undefined
  disabled: boolean
  onChange: (value: string) => void
}) {
  const firstPress = useRef(false)
  const [focused, setFocused] = useState(false)
  const showError = !!error && !(focused && value === '')
  return (
    <label>
      <span>
        {label}
        <small id={key + '-hint'}>{hint}</small>
      </span>
      <span className="adm-setting-value">
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          required
          aria-label={label}
          aria-describedby={
            `${key}-hint ${key}-unit` + (showError ? ` ${key}-error` : '')
          }
          aria-invalid={showError}
          value={value}
          disabled={disabled}
          onPointerDown={e => {
            firstPress.current = document.activeElement !== e.currentTarget
          }}
          onFocus={e => {
            setFocused(true)
            e.currentTarget.select()
          }}
          onClick={e => {
            if (!firstPress.current) return
            firstPress.current = false
            const input = e.currentTarget
            const original = input.value
            input.select()
            // 触屏 WebKit 会在 click 后按点按位置重置光标。
            setTimeout(() => {
              if (
                document.activeElement === input &&
                input.value === original &&
                input.selectionStart === input.selectionEnd
              )
                input.select()
            }, 0)
          }}
          onBlur={() => setFocused(false)}
          onChange={e => onChange(e.target.value)}
        />
      </span>
      <span className="adm-setting-unit" id={key + '-unit'}>
        {unit}
      </span>
      {showError && (
        <span role="alert" id={key + '-error'} className="text-danger">
          {error}
        </span>
      )}
    </label>
  )
}
