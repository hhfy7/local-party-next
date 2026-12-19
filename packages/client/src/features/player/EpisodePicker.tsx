import { OverlayPresence } from '@/components/ui/OverlayPresence'
import { presentDialog, useOverlayExit } from '@/components/ui/overlayMotion'
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { ControlIcon } from '@/components/icons/ControlIcon'
import { ChoiceList, type ChoiceProps } from '@/components/ui/Choices'
import './episode-picker.css'

// In portrait the stage shares its height with chat below the video.
const narrow = window.matchMedia?.(
  '(max-width: 767px), (max-height: 680px), (max-width: 1199px) and (orientation: portrait)',
)
const searchThreshold = 12
function observeLayout(update: () => void) {
  narrow?.addEventListener('change', update)
  return () => narrow?.removeEventListener('change', update)
}
const useSheet = () =>
  useSyncExternalStore(observeLayout, () => !!narrow?.matches)

interface Props extends ChoiceProps {
  expanded: boolean
  onExpand: (open: boolean) => void
  parts?: boolean
  heading?: string
}

export function EpisodePicker(props: Props) {
  const { expanded, onExpand, label, value, options, disabled } = props
  const id = useId()
  const sheet = useSheet()
  const trigger = useRef<HTMLButtonElement>(null)
  const selected = options.find(o => o.value === value)
  const summary = !selected
    ? '请重新选集'
    : props.parts
      ? selected.number + ' · ' + selected.label
      : selected.number + ' / 共 ' + options.length + ' 集'
  const open = expanded && !disabled
  const returnFocus = useRef(false)
  useLayoutEffect(() => {
    if (!open && returnFocus.current)
      trigger.current?.focus({ preventScroll: true })
    returnFocus.current = open
  }, [open])

  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="cinema-field choice-trigger episode-trigger"
        hidden={open && !sheet}
        aria-label={(props.parts ? label : '选集') + ' ' + summary}
        aria-description={props.parts ? undefined : label}
        aria-haspopup={sheet ? 'dialog' : 'listbox'}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled}
        onClick={() => onExpand(true)}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            onExpand(true)
          }
        }}
      >
        {!props.parts && <strong>选集</strong>}
        <span>{summary}</span>
        <ControlIcon name="chevron" />
      </button>
      <OverlayPresence>
        {open && <EpisodePanel {...props} id={id} sheet={sheet} />}
      </OverlayPresence>
    </>
  )
}

function EpisodePanel({
  id,
  sheet,
  heading,
  options,
  label,
  parts,
  value,
  onChange,
  onExpand,
}: Props & { id: string; sheet: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const { closing, reopening } = useOverlayExit(dialog)
  const search = useRef<HTMLInputElement>(null)
  const editing = useRef(false)
  const [searching, setSearching] = useState(options.length > searchThreshold)
  const [query, setQuery] = useState('')
  const key = query.trim().toLowerCase()
  const digits = key.match(/^(?:第\s*|p\s*)?(\d+)\s*集?$/)?.[1]
  const numbered =
    digits &&
    options.find(o => Number(o.number?.match(/\d+/)?.[0]) === Number(digits))
  const results = !key
    ? options
    : numbered
      ? [numbered]
      : options.filter(o => o.label.toLowerCase().includes(key))
  const close = () => onExpand(false)
  const choose = (next: string) => {
    onChange(next)
    close()
  }
  useLayoutEffect(() => {
    if (closing) return
    const modal = dialog.current
    const restoreSearch = editing.current
    const dismiss = modal ? presentDialog(modal) : undefined
    // Changing orientation can move this panel into or out of a native
    // dialog. Keep an active search, but never open the keyboard on entry.
    const target = restoreSearch
      ? search.current
      : panel.current?.querySelector<HTMLElement>('[tabindex="0"]')
    target?.focus({ preventScroll: true })
    return dismiss
  }, [sheet, closing])

  const content = (
    <div
      className="episode-panel"
      ref={panel}
      onFocus={event => {
        editing.current = event.target === search.current
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        event.preventDefault()
        event.stopPropagation()
        if (query) setQuery('')
        else close()
      }}
    >
      <div className="episode-head">
        <strong className="truncate">
          {parts ? '选择分 P' : (heading ?? '选集')}
        </strong>
        <span role="status">
          {key
            ? results.length + ' 个结果'
            : '共 ' + options.length + (parts ? ' P' : ' 集')}
        </span>
        {!searching && (
          <button
            type="button"
            className="text-action"
            onClick={() => setSearching(true)}
          >
            <ControlIcon name="search" />
            筛选
          </button>
        )}
        <button type="button" aria-label="收起选集" onClick={close}>
          <ControlIcon name="chevron" />
        </button>
      </div>
      {searching && (
        <div className="episode-search">
          <ControlIcon name="search" />
          <input
            type="search"
            ref={search}
            autoFocus={options.length <= searchThreshold}
            placeholder={parts ? '输入 P 号或标题' : '输入集数或标题'}
            aria-label={parts ? '筛选分 P' : '筛选分集'}
            autoComplete="off"
            value={query}
            onChange={event => setQuery(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Enter' && results.length === 1 && results[0]) {
                event.preventDefault()
                choose(results[0].value)
              } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                const edge = event.key === 'ArrowUp' ? 'last' : 'first'
                panel.current
                  ?.querySelector<HTMLElement>(
                    '[role="option"]:' + edge + '-child',
                  )
                  ?.focus()
              }
            }}
          />
        </div>
      )}
      {results.length ? (
        <ChoiceList
          id={id}
          label={label}
          value={value}
          options={results}
          onChange={choose}
        />
      ) : (
        <div id={id} className="episode-empty">
          没有找到匹配的分集
          <button
            type="button"
            className="text-action text-ready"
            onClick={() => {
              setQuery('')
              search.current?.focus()
            }}
          >
            清空筛选
          </button>
        </div>
      )}
    </div>
  )
  return sheet ? (
    <dialog
      ref={dialog}
      data-reopening={reopening || undefined}
      inert={closing}
      aria-hidden={closing || undefined}
      className="episode-sheet"
      aria-label={label}
      onCancel={event => {
        event.preventDefault()
        close()
      }}
      onClick={event => {
        if (event.target === event.currentTarget) close()
      }}
    >
      {content}
    </dialog>
  ) : (
    content
  )
}
