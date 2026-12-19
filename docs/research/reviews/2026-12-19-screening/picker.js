// 对照 packages/shared/src/videoLinks.ts。原型只识别链接和分 P，不查询平台。
function movieFromText(value) {
  const text = value.trim()
  if (
    !text ||
    text.length > 2248 ||
    (text.match(/https?:\/\//gi) || []).length !== 1
  )
    return
  const match = /https?:\/\/[^\s，。！？、；【】「」“”<>]+/i.exec(text)
  if (
    !match ||
    (match.index && !/[\s:：[(（【「“<】]/u.test(text[match.index - 1]))
  )
    return
  const address = match[0].replace(/[.,!?;:)\]}'"）】》…]+$/u, '')
  if (
    address.length > 2048 ||
    address.includes('\\') ||
    !/^https?:\/\/[^/]/i.test(address)
  )
    return
  let url
  try {
    url = new URL(address)
  } catch {
    return
  }
  if (url.port || url.username || url.password) return
  const host = url.hostname.replace(/^(?:m|www)\./, '')
  const path = url.pathname
  const bili = '哔哩哔哩'
  let platform,
    id,
    part = 1,
    display
  const short =
    /^https:\/\/(b23\.tv|bili2233\.cn)\/([a-z0-9]{1,32})\/?(?:[?#].*)?$/i.exec(
      address,
    )
  if (short) {
    platform = bili
    id = short[1].toLowerCase() + '/' + short[2]
    display = id
  } else if (host === 'bilibili.com') {
    platform = bili
    id = path.match(/^\/video\/(BV[0-9A-Za-z]{10})\/?$/)?.[1]
    const rawPart = url.searchParams.get('p') ?? '1'
    if (
      !id ||
      !/^[1-9]\d*$/.test(rawPart) ||
      !Number.isSafeInteger(Number(rawPart))
    )
      return
    part = Number(rawPart)
    display = id + ' · P' + part
  } else if (host === 'youtube.com' || url.hostname === 'youtu.be') {
    platform = 'YouTube'
    id =
      url.hostname === 'youtu.be'
        ? path.match(/^\/([\w-]{11})\/?$/)?.[1]
        : /^\/watch\/?$/.test(path)
          ? url.searchParams.get('v')
          : path.match(/^\/(?:shorts|embed)\/([\w-]{11})\/?$/)?.[1]
    if (!id || !/^[\w-]{11}$/.test(id)) return
    display = 'youtu.be/' + id
  } else return
  return {
    kind: 'online',
    platform,
    id,
    part,
    display,
    name:
      platform === 'YouTube'
        ? '潮汐'
        : filmNames[part - 1] || '逐光 · P' + part,
  }
}
function sameMovie(a, b) {
  if (!a || !b || a.kind !== b.kind) return false
  if (a.kind === 'file') return a === b
  if (a.id || b.id)
    return a.id === b.id && a.part === b.part && a.platform === b.platform
  return a.name === b.name
}
function pickerLabel() {
  if (!s.pick?.item) return '创建并进入　→'
  return s.pick.item.kind === 'file' ? '创建并打开影片' : '创建并放入影片'
}
function canPasteMovie() {
  return (
    !sheet.open &&
    !document.fullscreenElement &&
    !screens.querySelector('.enlarged') &&
    (s.page === 'create' || (s.page === 'room' && side !== 1 && !s.offline))
  )
}
function pickerPlacement() {
  return sub(0, s.page === 'create' ? '.home-picker' : '.source-dock')
}
function endPicking(focus = true) {
  s.pick = null
  s.reading = null
  showPicker()
  if (focus) {
    const opener = [
      ...views[0].querySelectorAll('[data-act=change],[data-act=pick]'),
    ].find(x => x.offsetWidth)
    opener?.focus({ preventScroll: true })
  }
}
function privatePreview(movie) {
  const details =
    movie.kind === 'file'
      ? (movie.size || '1 GB') + ' · 选定后另行分享'
      : movie.platform + ' · ' + movie.display + ' · 00:12'
  return (
    '<div class="quick" role="group" aria-label="影片预览">' +
    imageCard(movie.name, details) +
    (s.page === 'create'
      ? button('removeQuick', '×', 'plain-icon', 'aria-label="移除影片"')
      : '') +
    '</div>'
  )
}
function pickerContent(pick, home) {
  const item = pick.item
  if (!item) return ''
  const card = privatePreview(item)
  if (home) return card
  const queued = s.queue.some(m => sameMovie(m, item))
  const same = sameMovie(s.source, item)
  return (
    card +
    (s.source && !same
      ? '<small class="wait">换片会结束原分享、清除字幕并从头暂停。</small>'
      : '') +
    '<div class="actions">' +
    (item.platform === '哔哩哔哩' && item.part <= 3
      ? button('episodes', '选集')
      : '') +
    button(
      'addCandidate',
      queued ? '已在待播' : '加入待播',
      'lite',
      queued ? 'disabled' : '',
    ) +
    button(
      'chooseCandidate',
      same
        ? '已在房间'
        : s.source
          ? '确认换片'
          : item.kind === 'file'
            ? '确认打开'
            : '放入房间',
      'primary',
      same ? 'disabled' : '',
    ) +
    '</div>'
  )
}
// 更新卡片时不重建表单。中文输入法、密码、光标和聊天草稿各自留在原处。
function showPicker() {
  if (!['create', 'room'].includes(s.page)) return
  const home = s.page === 'create'
  const box = pickerPlacement()
  const pick = s.pick
  const mobile = sub(0, '.entry .quick-mobile')
  if (home) {
    sub(0, '[data-act=submit]').textContent = pickerLabel()
    if (mobile) mobile.hidden = !!pick && !s.reading
  }
  for (const b of views[0].querySelectorAll('[data-act=pick]')) {
    b.textContent = s.reading ? '取消粘贴' : home ? '粘贴链接' : '粘贴选片'
  }
  if (!pick) {
    box.replaceChildren()
    box.hidden = true
    return
  }
  const mode = [home, pick.draft != null, pick.choices === true].join('-')
  const rebuild = box.hidden || box.dataset.mode !== mode
  box.hidden = false
  if (rebuild) {
    box.dataset.mode = mode
    const manual = pick.draft != null
    const close = button(
      home ? 'removeQuick' : 'cancelSource',
      '取消',
      'cancel-pick',
    )
    const title = home
      ? '粘贴视频链接'
      : pick.choices
        ? '更换影片'
        : '仅房主可见'
    const header =
      home && !manual
        ? ''
        : '<div class="flex spread"><b>' + title + '</b>' + close + '</div>'
    const options = pick.choices
      ? '<div class="actions">' +
        button('pick', '粘贴选片', 'primary') +
        button('local', '打开本地视频', 'lite') +
        '</div>'
      : ''
    const input = manual
      ? '<div class="manual-line"><input class="paste-field" aria-label="视频链接" placeholder="哔哩哔哩或 YouTube" autocomplete="off" spellcheck="false" inputmode="url"><button type="button" data-act="pickDemo" class="lite">用样片</button></div>'
      : ''
    box.innerHTML =
      header +
      options +
      input +
      '<div class="paste-warning" role="status"></div><div class="preview-result" aria-live="polite"></div>'
    if (manual) box.querySelector('.paste-field').value = pick.draft
  }
  const warning = box.querySelector('.paste-warning')
  warning.textContent = pick.warning || ''
  const result = box.querySelector('.preview-result')
  const html = pickerContent(pick, home)
  if (result.dataset.template !== html) {
    result.innerHTML = html
    result.dataset.template = html
  }
  if (rebuild) appear(box)
}
function setSelection(pick) {
  s.reading = null
  s.pick = pick
  showPicker()
  if (!pick) return
  const node = pickerPlacement()
  if (pick.draft != null)
    node.querySelector('.paste-field').focus({ preventScroll: true })
  if (
    node.getBoundingClientRect().bottom > innerHeight ||
    node.getBoundingClientRect().top < 0
  )
    node.scrollIntoView({ block: 'nearest' })
}
function previewCandidate(movie) {
  if (sheet.open) sheet.close()
  setSelection({ item: movie })
}
function invalidReason(text) {
  return (text.match(/https?:\/\//gi) || []).length > 1
    ? '请只保留一个视频链接'
    : '请粘贴完整的哔哩哔哩或 YouTube 视频链接'
}
function editSelection(value) {
  s.reading = null
  const item = movieFromText(value)
  s.pick = {
    draft: value,
    item,
    warning: value.trim() && !item ? invalidReason(value) : '',
  }
  showPicker()
}
async function readMovie() {
  if (!canPasteMovie()) return
  if (s.reading) {
    s.reading = null
    showPicker()
    return
  }
  const request = {}
  s.reading = request
  showPicker()
  let text = '',
    reason = ''
  if (navigator.clipboard?.readText) {
    try {
      text = await navigator.clipboard.readText()
    } catch {
      reason = '浏览器未允许读取，请在这里粘贴。'
    }
  } else reason = '当前页面无法直接读取，请在这里粘贴。'
  if (request !== s.reading || !canPasteMovie()) return
  const item = movieFromText(text)
  if (item) return previewCandidate(item)
  // 不把无关的剪贴板内容回显在页面上。
  setSelection({
    draft: '',
    item: s.pick?.item,
    warning:
      reason || (text ? invalidReason(text) : '剪贴板为空，请在这里粘贴。'),
  })
}
function pasteMovie(event) {
  const target = event.target instanceof Element ? event.target : document.body
  if (
    event.defaultPrevented ||
    !canPasteMovie() ||
    target.closest('[data-side="1"]')
  )
    return
  if (
    !target.matches('.paste-field') &&
    target.closest('input,textarea,select,[role="textbox"],[contenteditable]')
  )
    return
  const item = movieFromText(event.clipboardData?.getData('text/plain') || '')
  if (!item) return
  event.preventDefault()
  previewCandidate(item)
}
