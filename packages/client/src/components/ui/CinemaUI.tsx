import { ControlIcon } from '@/components/icons/ControlIcon'
import { useState, type ComponentProps, type ReactNode } from 'react'
import { getTheme, setTheme, type ThemePreference } from './theme'

export function Brand() {
  return (
    <div className="cinema-brand" aria-label="Local Party · Private Cinema">
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32" fill="none">
          <path d="M3 8h11l-4 16H0L3 8Z" fill="#D78450" />
          <path d="M14 8h9l-4 16h-9l4-16Z" fill="#E9BA72" />
          <path d="M23 8h9l-4 16h-9l4-16Z" fill="#669788" />
        </svg>
      </span>
      <strong>Local Party</strong>
    </div>
  )
}

export function ThemeControl() {
  const [theme, changeTheme] = useState(getTheme)
  return (
    <label className="theme-control" title="放映室主题">
      <ControlIcon
        key={theme}
        name={theme === 'system' ? 'system' : theme === 'dark' ? 'moon' : 'sun'}
      />
      <select
        aria-label="放映室主题"
        value={theme}
        onChange={event => {
          const value = event.currentTarget.value as ThemePreference
          setTheme(value)
          changeTheme(value)
        }}
      >
        <option value="system">跟随系统</option>
        <option value="light">日场</option>
        <option value="dark">夜场</option>
      </select>
    </label>
  )
}

export function Button({
  variant = 'secondary',
  className = '',
  ...props
}: ComponentProps<'button'> & { variant?: 'primary' | 'secondary' | 'quiet' }) {
  return (
    <button
      {...props}
      className={`cinema-button cinema-button--${variant} ${className}`}
    />
  )
}
export const fieldClass = 'cinema-field'

export function StatusBadge({
  tone = 'neutral',
  children,
}: {
  tone?: 'ready' | 'attention' | 'neutral' | 'error'
  children: ReactNode
}) {
  return (
    <span className={`status-badge status-badge--${tone}`}>
      <span aria-hidden="true" className="status-dot" />
      {children}
    </span>
  )
}
