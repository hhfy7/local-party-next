import { useId, useState, type ReactNode } from 'react'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { getTheme, setTheme, useDarkTheme } from './theme'

const modes = [
  ['system', '自动'],
  ['light', '日场'],
  ['dark', '夜场'],
] as const

export function Appearance({ children }: { children?: ReactNode }) {
  const id = useId()
  const dark = useDarkTheme()
  const [theme, changeTheme] = useState(getTheme)
  return (
    <>
      <button
        type="button"
        className="header-icon appearance-button"
        aria-label="外观"
        popoverTarget={id}
      >
        <ControlIcon name={dark ? 'moon' : 'sun'} />
        <span>外观</span>
      </button>
      <div
        id={id}
        className="appearance-panel"
        popover="auto"
        onBeforeToggle={event => {
          event.currentTarget.inert = event.newState === 'closed'
        }}
        aria-label="外观设置"
      >
        <strong>外观</strong>
        <div className="appearance-modes" role="group" aria-label="放映室主题">
          {modes.map(([value, name]) => (
            <button
              type="button"
              key={value}
              aria-pressed={theme === value}
              onClick={() => {
                setTheme(value)
                changeTheme(value)
              }}
            >
              {name}
            </button>
          ))}
        </div>
        {children}
      </div>
    </>
  )
}
