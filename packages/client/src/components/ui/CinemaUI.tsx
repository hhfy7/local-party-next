import { type ComponentProps, type ReactNode } from 'react'

export function Brand() {
  return (
    <div
      className="cinema-brand"
      role="img"
      aria-label="Local Party · Private Cinema"
    >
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

export function Button({
  variant = 'secondary',
  className = '',
  ...props
}: ComponentProps<'button'> & {
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger'
}) {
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
