import { useId, useLayoutEffect, useRef, useState } from 'react'
import { ControlIcon } from '@/components/icons/ControlIcon'
import './choices.css'

export type Choice = { value: string; label: string; number?: string }

export interface ChoiceProps {
  label: string
  options: Choice[]
  value: string
  onChange: (value: string) => void
  disabled?: boolean
}

// Only scroll the list, not the enclosing card, dialog or page.
function reveal(list: HTMLElement, item: HTMLElement, center = false) {
  const top = item.offsetTop
  const bottom = top + item.offsetHeight
  if (center) {
    const offset = top - (list.clientHeight - item.offsetHeight) / 2
    list.scrollTop = offset < item.offsetHeight ? 0 : offset
  } else if (top < list.scrollTop) list.scrollTop = top
  else if (bottom > list.scrollTop + list.clientHeight)
    list.scrollTop = bottom - list.clientHeight
}

export function ChoiceList({
  id,
  label,
  options,
  value,
  onChange,
}: ChoiceProps & { id: string }) {
  const list = useRef<HTMLDivElement>(null)
  const selected = options.findIndex(item => item.value === value)
  useLayoutEffect(() => {
    const node = list.current
    const item = node?.children[Math.max(0, selected)]
    if (!node || !(item instanceof HTMLElement)) return
    const center = () => {
      const focused = document.activeElement
      reveal(
        node,
        focused instanceof HTMLElement && node.contains(focused)
          ? focused
          : item,
        true,
      )
    }
    center()
    // A parent dialog or popover can still be hidden during the first layout.
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(center)
    observer.observe(node)
    return () => observer.disconnect()
  }, [selected, options.length])

  return (
    <div
      ref={list}
      role="listbox"
      id={id}
      aria-label={label}
      className="choice-list"
    >
      {options.map((option, index) => (
        <button
          key={option.value}
          type="button"
          role="option"
          aria-selected={index === selected}
          tabIndex={index === Math.max(0, selected) ? 0 : -1}
          onClick={() => onChange(option.value)}
          onKeyDown={event => {
            const count = options.length
            const next =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? count - 1
                  : event.key === 'ArrowDown'
                    ? (index + 1) % count
                    : event.key === 'ArrowUp'
                      ? (index + count - 1) % count
                      : null
            if (next === null) return
            event.preventDefault()
            const node = list.current
            const item = node?.children[next]
            if (node && item instanceof HTMLElement) {
              item.focus({ preventScroll: true })
              reveal(node, item)
            }
          }}
        >
          {option.number && (
            <span className="choice-index">{option.number}</span>
          )}
          <span className="choice-label">{option.label}</span>
          <ControlIcon name="check" />
        </button>
      ))}
    </div>
  )
}

// A top-layer popover escapes scrolling sidebars and stays inside fullscreen
// and modal focus scopes. Fit it to whichever side of the trigger has room.
function place(panel: HTMLElement, trigger: HTMLElement, speed: boolean) {
  const box = trigger.getBoundingClientRect()
  const width = Math.min(
    innerWidth - 16,
    Math.max(box.width, speed ? 112 : 160),
  )
  const above = box.top - 14
  const below = innerHeight - box.bottom - 14
  panel.style.width = width + 'px'
  panel.style.maxHeight = 'none'
  const height = panel.offsetHeight
  const up = speed
    ? above >= height || above > below
    : below < height && above > below
  panel.toggleAttribute('data-above', up)
  panel.style.left =
    Math.max(8, Math.min(box.right - width, innerWidth - width - 8)) + 'px'
  panel.style.maxHeight = Math.max(0, up ? above : below) + 'px'
  panel.style.top =
    (up ? box.top - panel.offsetHeight - 6 : box.bottom + 6) + 'px'
}

export function ChoiceMenu({
  label,
  value,
  options,
  onChange,
  disabled,
  placeholder,
  speed = false,
}: ChoiceProps & { placeholder?: string; speed?: boolean }) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)
  const open = expanded && !disabled
  if (expanded && disabled) setExpanded(false)
  const selected = options.find(option => option.value === value)
  const selection = selected?.label ?? placeholder
  const close = () => {
    setExpanded(false)
    trigger.current?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    const node = panel.current
    const button = trigger.current
    if (!open || !node || !button) return
    node.showPopover?.({ source: button })
    const position = () => place(node, button, speed)
    position()
    const active = node.querySelector<HTMLElement>('[tabindex="0"]')
    active?.focus({ preventScroll: true })
    const scroll = (event: Event) => {
      if (event.target instanceof Node && !node.contains(event.target))
        position()
    }
    window.addEventListener('resize', position)
    document.addEventListener('scroll', scroll, true)
    return () => {
      window.removeEventListener('resize', position)
      document.removeEventListener('scroll', scroll, true)
      node.hidePopover?.()
    }
  }, [open, speed])
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={speed ? 'player-rate' : 'cinema-field choice-trigger'}
        aria-label={selection ? label + ' ' + selection : label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled}
        onClick={() => setExpanded(!open)}
        onKeyDown={event => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
          event.preventDefault()
          setExpanded(true)
        }}
      >
        <span>{selection}</span>
        <ControlIcon name="chevron" />
      </button>
      <div
        ref={panel}
        inert={!open}
        aria-hidden={!open || undefined}
        className={'choice-popup' + (speed ? ' rate-popup' : '')}
        popover="auto"
        onToggle={event => {
          if (
            event.newState === 'closed' &&
            !event.currentTarget.matches(':popover-open')
          )
            setExpanded(false)
        }}
        onKeyDown={event => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            event.preventDefault()
            close()
          }
        }}
        onBlur={event => {
          if (
            event.relatedTarget &&
            event.relatedTarget !== trigger.current &&
            !event.currentTarget.contains(event.relatedTarget)
          )
            setExpanded(false)
        }}
      >
        <ChoiceList
          id={id}
          label={label}
          options={options}
          value={value}
          onChange={next => {
            close()
            onChange(next)
          }}
        />
      </div>
    </>
  )
}
