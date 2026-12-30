import { useId, type ReactNode } from 'react'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { ThemeSwitch } from './ThemeSwitch'
import { setTheme, useTheme } from './theme'

export function Appearance({ children }: { children?: ReactNode }) {
  const id = useId()
  const { dark, preference } = useTheme()
  const automatic = preference === 'system'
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
        <div className="flex items-center justify-between">
          <strong>夜场模式</strong>
          <ThemeSwitch />
        </div>
        <button
          type="button"
          className="appearance-switch"
          aria-pressed={automatic}
          onClick={() =>
            setTheme(automatic ? (dark ? 'dark' : 'light') : 'system')
          }
        >
          跟随系统
          <span aria-hidden="true" />
        </button>
        {children}
      </div>
    </>
  )
}
