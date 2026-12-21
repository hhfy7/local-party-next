const $ = id => document.getElementById(id)
const canvas = $('picture')
const motion = matchMedia('(prefers-reduced-motion: reduce)')
const mouse = matchMedia('(any-hover: hover)')
const prev = document.createElement('canvas')
const weather = document.createElement('canvas')
let width, height, view, wind, air
let ready = false,
  paused = motion.matches,
  frame = 0,
  last = 0,
  clean = false
let which = 0,
  t = 0,
  fade = 0,
  count = 1,
  words = 0,
  demo = null
const plates = [
  {
    id: 'day',
    name: '晴海',
    focus: 0.57,
    draw: summer,
    hint: '轻点天空，带海鸥掠过灯塔',
    hoverHint: '在天空移动鼠标，海鸥会跟着飞',
    tone: '#31597b',
    time: [2.65, 3.3, 3.1, 2.92, 3.55, 3.35],
    key: [519, 193],
  },
  {
    id: 'mountains',
    name: '山林',
    focus: 0.608,
    draw: (time, seats) => valley(time, seats[1].p),
    hint: '轻点山谷，让薄雾从窗前散开',
    hoverHint: '鼠标掠过山谷，薄雾慢慢散开',
    tone: '#5b634b',
    time: [3.68, 2.4, 2.86, 2.14, 2.38, 2.59],
    key: [610, 296],
  },
  {
    id: 'coast',
    name: '海岸',
    focus: 0.797,
    draw: sunset,
    hint: '轻点落日，看波光沿海面铺开',
    hoverHint: '鼠标掠过海面，让波光随之亮起',
    tone: '#894a31',
    time: [5.3, 3.85, 4.47, 4.3, 3.83, 4.03],
    key: [719, 264],
  },
  {
    id: 'dune',
    name: '沙丘',
    focus: 0.62,
    draw: caravan,
    hint: '沿沙脊轻划，让细沙随风扬起',
    hoverHint: '沿沙脊移动鼠标，扬起细沙',
    tone: '#7e4d39',
    time: [4.7, 4.35, 4.15, 4.03, 4.36, 3.9],
    key: [597, 196],
  },
  {
    id: 'night',
    name: '星蚀',
    focus: 0.424,
    draw: eclipse,
    hint: '沿月轮轻划，拨动蚀缘的光',
    hoverHint: '沿月轮移动鼠标，拨动蚀缘的光',
    tone: '#343869',
    time: [4.25, 2.7, 2.96, 2.53, 2.43, 2.94],
    key: [865, 200],
  },
]
const seats = Array.from({ length: 7 }, (_, i) => ({
  p: i ? 0 : 1,
  q: 0,
  wait: 0,
  leaving: false,
}))
const deck = plates.map((plate, i) => {
  const image = new Image()
  image.src = stills[i]
  image.alt = ''
  const el = document.createElement('button')
  el.append(image, plate.name)
  el.onclick = () => change(i)
  document.querySelector('nav').append(el)
  return { image, el }
})
const digits = seats.map((_, i) => {
  const b = document.createElement('button')
  b.textContent = i + 1
  b.setAttribute('aria-label', i + 1 + ' 人')
  b.onclick = () => choose(i + 1)
  $('counts').append(b)
  return b
})
function labels() {
  const plate = plates[which]
  deck.forEach(({ el }, i) => el.setAttribute('aria-pressed', which === i))
  digits.forEach((b, i) => {
    b.toggleAttribute('data-lit', i + 1 < count)
    b.setAttribute('aria-pressed', i + 1 === count)
  })
  document.documentElement.style.setProperty('--tone', plate.tone)
  $('who').textContent =
    count === 1 ? '独自候场' : count === 7 ? '满员' : '一起候场'
  $('number').textContent = count
  $('minus').disabled = count === 1
  $('plus').disabled = count === 7
  $('hint').querySelector('span').textContent = paused
    ? '已暂停，点「播放」恢复互动'
    : mouse.matches
      ? plate.hoverHint
      : plate.hint
  $('demo').querySelector('span').textContent = demo ? '停止演示' : '依次入场'
  $('demo').setAttribute('aria-pressed', !!demo)
  $('pause').setAttribute('aria-pressed', paused)
  $('pause').setAttribute('aria-label', paused ? '播放' : '暂停')
  $('pause').querySelector('span').textContent = paused ? '播放' : '暂停'
  $('clean').setAttribute('aria-pressed', clean)
  $('clean').querySelector('span').textContent = clean ? '显示问句' : '纯风景'
  $('status').textContent =
    plate.name +
    '，' +
    count +
    ' 人。今晚' +
    (count > 1 ? '一起' : '') +
    '看什么？'
}
function settle() {
  words = Number(count > 1)
  seats.forEach((s, i) =>
    Object.assign(s, { p: Number(i < count), q: 0, wait: 0, leaving: false }),
  )
}
function fit() {
  const ratio = canvas.clientWidth / canvas.clientHeight
  height = canvas.height = Math.round(
    Math.min(
      1200,
      2048 / ratio,
      Math.max(760, canvas.clientHeight * Math.min(devicePixelRatio, 2)),
    ),
  )
  width = canvas.width = Math.round(height * ratio)
  fade = 0
}
function prepare(i) {
  which = i
  const image = deck[i].image
  weather.width = image.naturalWidth
  weather.height = image.naturalHeight
  wind = i ? landscape(weather, plates[i].id, null) : null
  air = seaBreeze()
}
function caption() {
  const veil = ctx.createLinearGradient(0, height * 0.72, 0, height)
  veil.addColorStop(0, '#06162900')
  veil.addColorStop(1, '#06152791')
  fill(0, 0, width, height, veil)
  const size = Math.round(Math.min(width * 0.076, height * 0.061))
  ctx.save()
  ctx.font =
    '600 ' + size + 'px "Noto Serif CJK SC","Songti SC","STSong","SimSun",serif'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#fffaf1'
  ctx.shadowColor = '#08182999'
  ctx.shadowBlur = size * 0.21
  ctx.shadowOffsetY = 2
  const x = width * 0.059,
    y = height * 0.895
  const end = x + ctx.measureText('今晚').width
  ctx.fillText('今晚', x, y)
  ctx.fillText('看什么？', end + ctx.measureText('一起').width * ease(words), y)
  ctx.globalAlpha = ease((words - 0.5) / 0.5)
  ctx.fillText('一起', end, y)
  ctx.restore()
}
function render(dt) {
  const plate = plates[which]
  const scale = Math.max(width / weather.width, height / weather.height)
  const w = width / scale,
    h = height / scale
  const x = (weather.width - w) * plate.focus
  const y = (weather.height - h) * (which === 0 ? 0.43 : 0.22)
  view = { x, y, w, h }
  ctx.save()
  ctx.scale(scale, scale)
  ctx.translate(-x, -y)
  ctx.drawImage(deck[which].image, 0, 0)
  if (which === 1) {
    const shade = ctx.createLinearGradient(0, 35, 0, 445)
    shade.addColorStop(0, '#15304400')
    shade.addColorStop(0.54, '#162f463b')
    shade.addColorStop(1, '#081f3991')
    fill(0, 0, 1024, 512, shade)
  }
  if (which === 1) backHills(t, seats)
  if (wind) {
    wind.paint(dt)
    ctx.drawImage(weather, 0, 0)
  } else air.update(dt, view)
  plate.draw(t, seats, view, air)
  ctx.restore()
  if (!clean) caption()
  if (fade > 0) {
    ctx.save()
    ctx.globalAlpha = ease(fade)
    ctx.drawImage(prev, 0, 0, width, height)
    ctx.restore()
  }
  $('bar').style.transform = 'scaleX(' + (demo ? demo.age / demo.end : 0) + ')'
}
function dissolve() {
  if (paused) {
    fade = 0
    return
  }
  prev.width = width
  prev.height = height
  prev.getContext('2d').drawImage(canvas, 0, 0)
  fade = 1
}
function change(i) {
  if (!ready || i === which) return
  dissolve()
  demo = null
  prepare(i)
  settle()
  labels()
  render(0)
}
function target(n) {
  // Don't disturb an existing arrival when another person joins. Changes
  // affect only the seats between the old and the new totals.
  const delta = Math.sign(n - count)
  for (let i = count; i !== n; i += delta) {
    const idx = delta > 0 ? i : i - 1
    const seat = seats[idx]
    seat.leaving = delta < 0
    seat.wait =
      (seat.p > 0 && seat.p < 1) || seat.q > 0
        ? 0
        : Math.abs(i - count) * (delta > 0 ? 0.55 : 0.25)
    if (seat.leaving && seat.p === 0) seat.wait = 0
  }
  count = n
  if (paused) {
    settle()
    fade = 0
  }
  labels()
}
function choose(n) {
  if (!ready) return
  demo = null
  target(Math.max(1, Math.min(7, n)))
  render(0)
}
function runDemo() {
  if (!ready) return
  if (demo) {
    demo = null
    labels()
    render(0)
    return
  }
  if (paused) play(true)
  if (count > 1 || seats.some((s, i) => i > 0 && s.p)) dissolve()
  count = 1
  settle()
  const arrivals = [1.32, 5.45, 7.74, 9.61, 11.94, 13.67]
  demo = { age: 0, arrivals, end: arrivals[5] + plates[which].time[5] + 1.25 }
  labels()
  render(0)
}
function step(dt) {
  t += dt
  fade = sat(fade - dt / 0.78)
  if (demo) {
    demo.age += dt
    if (demo.age >= demo.end) {
      demo = null
      labels()
    } else if (count < 7 && demo.age >= demo.arrivals[count - 1])
      target(count + 1)
  }
  const plate = plates[which]
  for (let i = 1; i < 7; i++) {
    const seat = seats[i]
    const advance = Math.max(0, dt - seat.wait)
    seat.wait = Math.max(0, seat.wait - dt)
    if (advance === 0) continue
    if (i < count) {
      // Rejoining before the fade is complete recovers the same subject.
      seat.q = sat(seat.q - advance / 1.45)
      seat.p = sat(seat.p + advance / plate.time[i - 1])
    } else if (seat.p > 0) {
      if (plate.id === 'dune' || plate.id === 'mountains') {
        seat.p = sat(seat.p - advance / (plate.time[i - 1] * 0.82))
      } else {
        // A boat continues past the cape and a star fades where it is.
        seat.q = sat(seat.q + advance / (plate.id === 'coast' ? 3.45 : 2.48))
        if (seat.q === 1) seat.p = seat.q = 0
      }
    }
  }
  words = sat(words + ((count > 1 ? 1 : -1) * dt) / 0.285)
  render(dt)
}
function tick(now) {
  frame = 0
  if (paused || document.hidden) return
  if (!last || now - last >= 31) {
    step(last ? Math.min(0.08, (now - last) / 1000) : 0)
    last = now
  }
  frame = requestAnimationFrame(tick)
}
function play(on) {
  paused = !on
  cancelAnimationFrame(frame)
  frame = last = 0
  labels()
  if (!paused && !document.hidden && ready) frame = requestAnimationFrame(tick)
}
function respond(x, y, hover = false) {
  if (paused || !ready) return
  if (wind) wind.steer(x, y, hover ? 0.28 : 1)
  else air.steer((x - view.x) / view.w, (y - view.y) / view.h, hover)
}
function pointer(e) {
  if (!ready || paused) return
  const b = canvas.getBoundingClientRect()
  respond(
    view.x + (view.w * (e.clientX - b.left)) / b.width,
    view.y + (view.h * (e.clientY - b.top)) / b.height,
    e.type === 'pointermove' && !e.buttons,
  )
}
function enlarge(on) {
  document.body.classList.toggle('large', on)
  for (const node of document.querySelectorAll('main > :not(figure)'))
    node.inert = on
  if (ready) {
    fit()
    render(0)
  }
  $(on ? 'back' : 'expand').focus({ preventScroll: true })
}
$('plus').onclick = () => choose(count + 1)
$('minus').onclick = () => choose(count - 1)
$('pause').onclick = () => play(paused)
$('demo').onclick = runDemo
$('expand').onclick = () => enlarge(true)
$('back').onclick = () => enlarge(false)
$('clean').onclick = () => {
  clean = !clean
  labels()
  if (ready) {
    fade = 0
    render(0)
  }
}
canvas.onclick = pointer
canvas.onpointermove = e => {
  if ((e.pointerType === 'mouse' && !e.buttons) || e.buttons === 1) pointer(e)
}
canvas.onkeydown = e => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    if (!e.repeat) respond(...plates[which].key)
  }
}
document.addEventListener('keydown', e => {
  if (
    e.defaultPrevented ||
    e.metaKey ||
    e.ctrlKey ||
    e.altKey ||
    e.isComposing ||
    !ready
  )
    return
  if (/^[1-7]$/.test(e.key)) choose(Number(e.key))
  else if (e.key === 'ArrowRight') change((which + 1) % 5)
  else if (e.key === 'ArrowLeft') change((which + 4) % 5)
  else if (e.key === '+' || e.key === '=') choose(count + 1)
  else if (e.key === '-') choose(count - 1)
  else if (e.key === 'Escape' && document.body.classList.contains('large'))
    enlarge(false)
  else return
  e.preventDefault()
})
document.addEventListener('visibilitychange', () => {
  if (ready) play(!paused)
})
window.addEventListener('resize', () => {
  if (ready) {
    fit()
    render(0)
  }
})
mouse.addEventListener('change', labels)
motion.addEventListener('change', () => {
  if (!ready) return
  demo = null
  fade = 0
  settle()
  play(!motion.matches)
  render(0)
})
Promise.all([...deck.map(d => d.image.decode()), document.fonts.ready])
  .then(() => {
    fit()
    prepare(0)
    ready = true
    render(0)
    play(!paused)
  })
  .catch(e => {
    $('hint').querySelector('span').textContent = '画面未能载入，请重新打开。'
    console.error(e)
  })
