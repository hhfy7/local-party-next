const $ = id => document.getElementById(id)
const root = document.querySelector('main')
const canvas = $('film'),
  ctx = canvas.getContext('2d', { alpha: false })
const small = matchMedia(
  '(max-width: 649px), (max-width:780px) and (orientation:portrait)',
)
const reduced = matchMedia('(prefers-reduced-motion:reduce)')
const hover = matchMedia('(any-hover:hover)')
const icons = {
  mobile: 'M8 2.5h8q2 0 2 2v15q0 2-2 2H8q-2 0-2-2v-15q0-2 2-2ZM11 18.5h2',
  pc: 'M4 4h16q2 0 2 2v10H2V6q0-2 2-2ZM12 16v4M8 20h8',
  eye: 'M2 12Q12-4 22 12Q12 28 2 12ZM15 12a3 3 0 1 0-6 0 3 3 0 1 0 6 0',
  image:
    'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM3 17l5-6 5 6 3-3 5 5M17 8a1.5 1.5 0 1 0-3 0 1.5 1.5 0 1 0 3 0',
  pause: 'M8.5 5v14M15.5 5v14',
  play: 'M6 4L20 12L6 20Z',
  stop: 'M5 5h14v14H5Z',
  hand: 'M7.5 12V5a1.5 1.5 0 0 1 3 0v5-6.5a1.5 1.5 0 0 1 3 0V10 5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-13 4l-4-6a1.6 1.6 0 0 1 2.5-2l2.5 3Z',
  cursor: 'M4 3l16 8-7 2 4 6-2.5 1.5-4-6-3.5 5Z',
  people:
    'M3 20v-1a6 5 0 0 1 12 0v1M13 7a4 4 0 1 0-8 0 4 4 0 1 0 8 0M16 4q5 3 0 6M18 14q4 1 3 6',
  add: 'M2 20v-1a6.5 5 0 0 1 13 0v1M12.5 7a4 4 0 1 0-8 0 4 4 0 1 0 8 0M19 8v6M16 11h6',
  remove: 'M5 12h14',
  replay: 'M3 4v6h6M3.5 10a8.5 8.5 0 1 1 2 8',
  series: 'M4 5l10 7-10 7ZM18 5v14',
}
const symbol = key =>
  '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' +
  icons[key] +
  '"/></svg>'
const scenes = [
  ['mountains', '山林', 0.608, 0.58, '山谷，拨开薄雾', '#4f523e'],
  ['coast', '海岸', 0.812, 0.59, '海面，拨动落日的倒影', '#70402d'],
  ['dune', '沙丘', 0.6, 0.35, '沙脊，看风吹起围巾', '#664535'],
  ['night', '星蚀', 0.421, 0.37, '月轮，牵动边缘的光', '#2c3c63'],
].map(([id, name, x, y, hint, tone], index) => {
  const image = new Image()
  image.alt = ''
  image.src = stills[index]
  const el = document.createElement('button')
  el.append(image, name)
  el.onclick = () => select(index)
  document.querySelector('nav').append(el)
  return { id, name, image, x, y, hint, tone, el }
})
let index = 0,
  count = 1,
  scene,
  view,
  ready = false,
  paused = reduced.matches,
  clean = false
let held = null,
  raf = 0,
  stamp = 0,
  until = 0,
  plan = null,
  hello = 0,
  delay = 0
let keyX = 0.65,
  keyY = 0.42,
  phone = null
function label(id, icon, text, pressed, hide = false) {
  const b = $(id)
  b.innerHTML = symbol(icon) + (hide ? '' : '<span>' + text + '</span>')
  b.title = text
  b.setAttribute('aria-label', text)
  if (pressed !== undefined) b.setAttribute('aria-pressed', pressed)
}
function controls() {
  const current = scenes[index]
  root.dataset.scene = current.id
  root.toggleAttribute('data-together', count > 1)
  $('extra').setAttribute('aria-hidden', count === 1)
  root.toggleAttribute('data-clean', clean)
  root.dataset.count = count
  scenes.forEach(({ el }, i) => el.setAttribute('aria-pressed', i === index))
  document.documentElement.style.setProperty('--tone', current.tone)
  document.querySelector('.count').innerHTML = symbol('people') + count + ' 人'
  label('less', 'remove', '朋友离开', undefined, true)
  label('add', 'add', count === 7 ? '已满员' : '朋友加入')
  label('replay', 'replay', '重看相遇')
  label(
    'auto',
    plan === 'all' ? 'stop' : 'series',
    plan === 'all' ? '停止演示' : '依次入场',
    plan === 'all',
  )
  label(
    'pause',
    paused ? 'play' : 'pause',
    paused ? '播放' : '暂停',
    paused,
    true,
  )
  label('clean', clean ? 'eye' : 'image', clean ? '显示问句' : '纯风景', clean)
  const isPhone = phone ?? small.matches
  label('format', isPhone ? 'pc' : 'mobile', isPhone ? '电脑取景' : '手机取景')
  $('add').disabled = count === 7
  $('less').disabled = count === 1
  $('hint').innerHTML =
    symbol(hover.matches ? 'cursor' : 'hand') +
    '<span>' +
    (paused
      ? '已暂停，点播放恢复互动'
      : plan === 'once'
        ? '试着轻划，朋友马上就到'
        : (hover.matches ? '鼠标移过' : '轻划') + current.hint) +
    '</span>'
}
function fit() {
  const box = canvas.getBoundingClientRect()
  const dpr = min(devicePixelRatio || 1, 2, 2048 / box.width, 1250 / box.height)
  const width = (canvas.width = Math.round(box.width * dpr))
  const height = (canvas.height = Math.round(box.height * dpr))
  const { w, h } = scene,
    plate = scenes[index]
  // Align the natural landmarks instead of panning the camera on a new arrival.
  const s = max(width / w, height / h)
  view = { s, x: (w - width / s) * plate.x, y: (h - height / s) * plate.y }
  scene.paint(0, view, false)
}
function frame(now) {
  raf = 0
  if (document.hidden || paused) return
  if (stamp && now - stamp < 15) {
    raf = requestAnimationFrame(frame)
    return
  }
  const dt = stamp ? min(0.065, (now - stamp) / 1000) : 1 / 60
  stamp = now
  if (hello > 0 && (hello -= dt) <= 0) $('hello').classList.remove('show')
  if (plan && (delay -= dt) <= 0) {
    if (plan === 'once' || count === 6) plan = null
    change(count + 1)
    delay = count === 2 ? 4.6 : 2.85
  }
  scene.paint(dt, view, held !== null)
  if (now < until || plan || held !== null) {
    if (!raf) raf = requestAnimationFrame(frame)
  } else stamp = 0
}
function wake() {
  until = performance.now() + 16000
  if (!raf && !paused && !document.hidden && ready)
    raf = requestAnimationFrame(frame)
}
function clearMessage() {
  hello = 0
  $('hello').classList.remove('show')
}
function dissolve() {
  const still = $('still')
  if (!paused) {
    still.width = canvas.width
    still.height = canvas.height
    still.getContext('2d').drawImage(canvas, 0, 0)
    still.getAnimations().forEach(a => a.cancel())
    still.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 420,
      easing: 'ease-in-out',
    })
  }
}
function select(i, initial = false) {
  if (!initial && (!ready || i === index)) return
  if (!initial) dissolve()
  index = i
  const current = scenes[i]
  plan = null
  held = null
  clearMessage()
  scene = makeScene(ctx, current.image, current.id, count)
  fit()
  controls()
  wake()
}
function change(n) {
  if (!ready || n < 1 || n > 7) return
  if (count === n) {
    controls()
    return
  }
  const arrival = n > count
  count = n
  scene.seats.change(count - 1, !paused)
  if (arrival && !paused) {
    $('hello').textContent = [
      '',
      '',
      '小林来了',
      '小满来了',
      '阿禾来了',
      '小夏来了',
      '白露来了',
      '阿远来了',
    ][count]
    $('hello').classList.add('show')
    hello = 1.8
  } else clearMessage()
  controls()
  if (paused) {
    scene.seats.settle()
    scene.paint(0, view, false)
  }
  wake()
}
function run(mode) {
  if (!ready) return
  if (mode === 'all' && plan === 'all') {
    plan = null
    controls()
    return
  }
  clearMessage()
  paused = false
  plan = mode
  // A short rewind only resets the cast. Do not interrupt a running gesture.
  if (scene.seats.seats.some((s, i) => i && s.progress > 0)) dissolve()
  count = 1
  scene.seats.change(0, false)
  scene.seats.settle()
  delay = 1.85
  controls()
  wake()
}
$('add').onclick = () => {
  plan = null
  change(count + 1)
}
$('less').onclick = () => {
  plan = null
  change(count - 1)
}
$('auto').onclick = () => run('all')
$('replay').onclick = () => run('once')
$('clean').onclick = () => {
  clean = !clean
  controls()
}
$('format').onclick = () => {
  phone = !(phone ?? small.matches)
  if (phone === small.matches) {
    phone = null
    delete root.dataset.format
  } else root.dataset.format = phone ? 'phone' : 'pc'
  controls()
}
function pause(value) {
  paused = value
  if (paused) {
    held = null
    cancelAnimationFrame(raf)
    raf = stamp = 0
    clearMessage()
  } else wake()
  controls()
}
$('pause').onclick = () => pause(!paused)
function point(e) {
  if (!ready || paused) return
  const b = canvas.getBoundingClientRect()
  const u = sat((e.clientX - b.left) / b.width),
    v = sat((e.clientY - b.top) / b.height)
  gesture(u, v, held !== null ? 1 : 0.76)
}
function gesture(u, v, strength) {
  scene.stroke(
    view.x + (u * canvas.width) / view.s,
    view.y + (v * canvas.height) / view.s,
    strength,
  )
  wake()
}
canvas.onpointerdown = e => {
  if (!e.isPrimary || e.button !== 0 || paused) return
  held = e.pointerId
  canvas.setPointerCapture(held)
  point(e)
}
canvas.onpointermove = e => {
  if (
    e.pointerId === held ||
    (held === null && e.pointerType === 'mouse' && !e.buttons)
  )
    point(e)
}
function release(e) {
  if (e.pointerId === held) held = null
}
canvas.onpointerup =
  canvas.onpointercancel =
  canvas.onlostpointercapture =
    release
canvas.oncontextmenu = e => e.preventDefault()
canvas.onkeydown = e => {
  if (
    !ready ||
    paused ||
    !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)
  )
    return
  e.preventDefault()
  keyX = limit(
    keyX + 0.08 * ((e.key === 'ArrowRight') - (e.key === 'ArrowLeft')),
    0.04,
    0.96,
  )
  keyY = limit(
    keyY + 0.09 * ((e.key === 'ArrowDown') - (e.key === 'ArrowUp')),
    0.04,
    0.96,
  )
  gesture(keyX, keyY, 1)
}
document.onkeydown = e => {
  if (!ready || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
  if (/^[1-7]$/.test(e.key)) {
    plan = null
    change(+e.key)
  }
  if (e.key.toLowerCase() === 'r') run('once')
}
document.onvisibilitychange = () => {
  if (document.hidden) {
    held = null
    cancelAnimationFrame(raf)
    raf = stamp = 0
  } else wake()
}
reduced.onchange = () => pause(reduced.matches)
small.onchange = () => {
  phone = null
  delete root.dataset.format
  controls()
}
hover.onchange = controls
Promise.all(scenes.map(s => s.image.decode()))
  .then(() => {
    ready = true
    select(0, true)
    $('load').hidden = true
    new ResizeObserver(() => {
      if (ready) fit()
    }).observe(canvas)
  })
  .catch(error => {
    $('load').textContent = '无法载入画面，请用浏览器打开。'
    console.error(error)
  })
