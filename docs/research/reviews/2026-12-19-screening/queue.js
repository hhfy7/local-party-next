// 待播沿用房主当前页的影片顺序。片尾只提醒，确认才切换。
const listIcon =
  '<svg viewBox="0 0 22 22" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h16M3 10h10M3 15h6"/><path d="M14 13v6l5-3z" fill="currentColor"/></svg>'
function queueButton() {
  const first = escapeText(s.queue[0].name)
  return button(
    'queue',
    listIcon +
      '待播 <span>' +
      s.queue.length +
      '</span><b>下一部 · ' +
      first +
      '</b>',
    'queue-button',
    'aria-haspopup="dialog" title="下一部 · ' + first + '"',
  )
}
function queueRow(item) {
  const row = document.createElement('li')
  row.tabIndex = -1
  const title = escapeText(item.name)
  const local = item.kind === 'file'
  const detail = local
    ? '本地视频 · ' + (item.size || '1 GB')
    : [item.platform || '在线影片', item.part ? 'P' + item.part : '', '00:12']
        .filter(Boolean)
        .join(' · ')
  const thumb = local
    ? '<span class="file-frame" aria-hidden="true">▻</span>'
    : '<img src="' + art.posterFor(item.name) + '" alt="">'
  row.innerHTML =
    '<div class="still">' +
    thumb +
    '</div><div class="item-name"><div class="order"></div><b>' +
    title +
    '</b><small>' +
    escapeText(detail) +
    '</small></div>' +
    button('first', '置顶', 'pin', 'aria-label="置顶 ' + title + '"') +
    button(
      'remove',
      '×',
      'remove-queued',
      'aria-label="移除 ' + title + '" title="移除"',
    )
  return row
}
function describeQueue() {
  const list = sheet.querySelector('ol')
  Array.from(list.children).forEach((row, index) => {
    row.querySelector('.order').textContent = index
      ? '第 ' + (index + 1) + ' 部'
      : '下一部'
    const first = row.querySelector('.pin')
    first.hidden = index === 0
    first.dataset.act = 'first:' + index
    row.querySelector('.remove-queued').dataset.act = 'remove:' + index
  })
  const first = s.queue[0]
  sheet.querySelector('.queue-count').textContent =
    '仅房主可见 · 共 ' + s.queue.length + ' 部'
  sheet.querySelector('.queue-effect').textContent =
    (s.source
      ? '确认后全房从头暂停，原字幕和当前分享会清除。'
      : '放入后从头暂停，等你开播。') +
    (first.kind === 'file' ? '本地视频需要另行分享。' : '')
  const confirm = sheet.querySelector('[data-act=useQueue]')
  confirm.textContent = s.source ? '确认换片' : '放入房间'
  confirm.title = '《' + first.name + '》'
  confirm.disabled = s.offline
}
function queueModal(ended = false) {
  if (!s.queue.length) return
  modal(
    0,
    ended ? '这部看完了，接着看？' : '待播列表',
    '<small class="queue-count"></small><ol aria-label="待播影片"></ol><p class="queue-effect"></p><span class="visually-hidden" role="status"></span>',
    button('close', ended ? '稍后再说' : '关闭') +
      button('useQueue', '确认换片', 'primary'),
    'queue',
  )
  const list = sheet.querySelector('ol')
  list.append(...s.queue.map(queueRow))
  describeQueue()
  positionQueue()
}
function positionQueue() {
  if (!sheet.open || sheet.dataset.kind !== 'queue') return
  const panel = sub(0, '.main').getBoundingClientRect()
  const anchor = sub(0, '[data-act=queue]')?.getBoundingClientRect()
  const x = Math.max(
    14,
    Math.min(panel.left + 14, innerWidth - sheet.offsetWidth - 14),
  )
  const bottom = Math.max(
    14,
    Math.min(
      innerHeight - sheet.offsetHeight - 14,
      innerHeight - (s.source && anchor ? anchor.top : panel.bottom) + 10,
    ),
  )
  sheet.style.setProperty('--queue-x', x + 'px')
  sheet.style.setProperty('--queue-bottom', bottom + 'px')
}
window.addEventListener('resize', positionQueue)
function editQueue(action, index) {
  const list = sheet.querySelector('ol')
  const rows = Array.from(list.children)
  const positions = new Map(
    rows.map(row => [row, row.getBoundingClientRect().top]),
  )
  const [entry] = s.queue.splice(index, 1)
  const pin = action === 'first'
  if (pin) {
    s.queue.unshift(entry)
    list.prepend(rows[index])
    list.scrollTop = 0
  } else rows[index].remove()
  render()
  if (!s.queue.length) {
    sheet.close()
    sub(0, '[data-act=change], [data-act=pick]')?.focus({ preventScroll: true })
    return
  }
  describeQueue()
  positionQueue()
  const target = list.children[pin ? 0 : Math.min(index, s.queue.length - 1)]
  target.focus({ preventScroll: true })
  target.scrollIntoView({ block: 'nearest' })
  sheet.querySelector('[role=status]').textContent =
    entry.name + (pin ? '已置顶' : '已移除') + '，下一部是' + s.queue[0].name
  if (!prefs.motion) return
  for (const row of list.children) {
    const delta = positions.get(row) - row.getBoundingClientRect().top
    if (Math.abs(delta) < 1) continue
    row.getAnimations().forEach(a => a.cancel())
    row.animate(
      [{ transform: 'translateY(' + delta + 'px)' }, { transform: 'none' }],
      { duration: 235, easing: glide },
    )
  }
}
