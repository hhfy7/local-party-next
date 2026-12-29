import { useId, useState, type ReactNode } from 'react'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { ThemeSwitch } from './ThemeSwitch'
import { getTheme, setTheme, useDarkTheme } from './theme'

const modes = [
  ['system', '自动'],
  ['light', '日场'],
  ['dark', '夜场'],
] as const

export function Appearance({
  children,
  quickSwitch = false,
}: {
  children?: ReactNode
  quickSwitch?: boolean
}) {
  const id = useId()
  const dark = useDarkTheme()
  const [theme, changeTheme] = useState(getTheme)
  function select(value: typeof theme) {
    setTheme(value)
    changeTheme(value)
  }

  const toggle = (
    <ThemeSwitch
      dark={dark}
      onToggle={() => select(useDarkTheme.getState() ? 'light' : 'dark')}
    />
  )
  return (
    <>
      {quickSwitch && toggle}
      <button
        type="button"
        className="header-icon appearance-button"
        aria-label="外观"
        popoverTarget={id}
      >
        <ControlIcon name={quickSwitch ? 'sliders' : dark ? 'moon' : 'sun'} />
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
        <div className="flex items-center justify-between">
          <strong>外观</strong>
          {!quickSwitch && toggle}
        </div>
        <div className="appearance-modes" role="group" aria-label="放映室主题">
          {modes.map(([value, name]) => (
            <button
              type="button"
              key={value}
              aria-pressed={theme === value}
              onClick={() => select(value)}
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
