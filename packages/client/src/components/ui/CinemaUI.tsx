import { useState, type ComponentProps, type ReactNode } from 'react'
import { getTheme, setTheme, type ThemePreference } from './theme'

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="cinema-brand" aria-label="Local Party · Private Cinema">
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32" fill="none">
          <rect
            x="5"
            y="8"
            width="22"
            height="17"
            rx="3"
            stroke="currentColor"
            strokeWidth="2"
          />
          <path
            d="m5 17 22-9M11 21h10"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path d="m15 12 4 3-4 3z" fill="currentColor" />
        </svg>
      </span>
      {!compact && (
        <span>
          <strong>Local Party</strong>
          <small>PRIVATE CINEMA</small>
        </span>
      )}
    </div>
  )
}

export function ThemeControl() {
  const [theme, changeTheme] = useState(getTheme)
  return (
    <label className="theme-control" title="放映室主题">
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4m0-12.8L17 7M7 17l-1.4 1.4"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="1.5" />
      </svg>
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
