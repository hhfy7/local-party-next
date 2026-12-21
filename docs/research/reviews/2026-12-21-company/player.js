const $ = id => document.getElementById(id)
// Same sample time across all four scenes.
const period = '今晚'
const plates = [
  {
    id: 'mountains',
    name: '山林',
    caption: '隔谷的灯',
    hint: '看右侧林间的那扇窗。',
    focus: 0.61,
    draw: valley,
    seconds: 4.25,
  },
  {
    id: 'coast',
    name: '海岸',
    caption: '顺风归航',
    hint: '留意左边山岬的尽头。',
    focus: 0.795,
    draw: seaway,
    seconds: 5.3,
  },
  {
    id: 'dune',
    name: '沙丘',
    caption: '走上沙脊',
    hint: '看旅人身后那段沙脊。',
    focus: 0.65,
    draw: ridge,
    seconds: 4.7,
  },
  {
    id: 'night',
    name: '星蚀',
    caption: '星光相伴',
    hint: '看月轮左上方的星空。',
    focus: 0.295,
    draw: starlight,
    seconds: 4.25,
  },
]
const canvas = $('picture')
const motion = matchMedia('(prefers-reduced-motion: reduce)')
const atmosphere = document.createElement('canvas')
const prev = document.createElement('canvas')
let width = 1500,
  height = 900
let which = 0,
  t = 0,
  subject = 0,
  paired = false,
  words = 0,
  departure = null
let fade = 0,
  wind,
  crop,
  autoplay = false,
  elapsed = 0,
  played = 0
let waiting = -1,
  clean = false,
  paused = motion.matches,
  frame = 0,
  last = 0,
  ready = false
const chapter = 9
const deck = plates.map((scene, i) => {
  const image = new Image()
  image.src = stills[i]
  image.alt = ''
  const el = document.createElement('button')
  el.type = 'button'
  el.append(image, scene.name)
  el.onclick = () => change(i)
  document.querySelector('nav').append(el)
  return { image, el }
})
function labels() {
  const plate = plates[which]
  for (const [i, { el }] of deck.entries())
    el.setAttribute('aria-pressed', i === which)
  $('hint').textContent = clean ? '' : plate.hint
  $('label').textContent = clean ? plate.name : plate.caption
  $('presence').setAttribute('aria-pressed', paired)
  $('presence').querySelector('span').textContent = paired
    ? '朋友离开'
    : '朋友加入'
  $('presence')
    .querySelector('path')
    .setAttribute(
      'd',
      'M2 20Q2 14 9 14T16 20M15 11H23' + (paired ? '' : 'M19 7V15'),
    )
  $('pause').setAttribute('aria-pressed', paused)
  $('pause').setAttribute('aria-label', paused ? '播放' : '暂停')
  $('show').querySelector('span').textContent = autoplay
    ? '结束连播'
    : '连播四景'
  $('clean').querySelector('span').textContent = clean ? '显示问句' : '纯风景'
  $('clean').setAttribute('aria-pressed', clean)
  $('status').textContent =
    plate.name +
    '。' +
    (paired ? '朋友已在场。' : '独自候场。') +
    period +
    (paired ? '一起' : '') +
    '看什么？'
}
function prepare(i) {
  which = i
  const image = deck[which].image
  atmosphere.width = image.naturalWidth
  atmosphere.height = image.naturalHeight
  wind = landscape(atmosphere, plates[i].id, null)
  departure = null
}
function fit() {
  const ratio = canvas.clientWidth / canvas.clientHeight
  width = canvas.width = Math.round(900 * ratio)
  height = canvas.height = 900
  fade = 0
}
function pictureText() {
  const fs = Math.round(Math.min(width * 0.076, height * 0.058))
  ctx.save()
  ctx.textBaseline = 'alphabetic'
  const x = width * 0.065,
    y = height * 0.904
  ctx.font =
    '600 ' + fs + 'px "Noto Serif CJK SC","Songti SC","STSong","SimSun",serif'
  ctx.fillStyle = '#fffaf1'
  ctx.shadowColor = '#061126aa'
  ctx.shadowBlur = 12
  ctx.shadowOffsetY = 2
  const end = x + ctx.measureText(period).width
  const space = ctx.measureText('一起').width
  ctx.fillText(period, x, y)
  ctx.fillText('看什么？', end + space * ease(words), y)
  ctx.globalAlpha = ease((words - 0.57) / 0.43)
  ctx.fillText('一起', end, y)
  ctx.restore()
}
function render(dt) {
  const plate = plates[which]
  const scale = Math.max(width / atmosphere.width, height / atmosphere.height)
  const left = (width - atmosphere.width * scale) * plate.focus
  const top = (height - atmosphere.height * scale) * 0.18
  crop = { left, top, scale }
  ctx.save()
  ctx.translate(left, top)
  ctx.scale(scale, scale)
  ctx.drawImage(deck[which].image, 0, 0)
  if (which === 0) {
    // A cooler pocket of shade below the summit gives the lamps a dark surround.
    const shade = ctx.createLinearGradient(0, 35, 0, 445)
    shade.addColorStop(0, '#15304400')
    shade.addColorStop(0.54, '#162f463b')
    shade.addColorStop(1, '#081f3991')
    fill(0, 0, 1024, 512, shade)
  }
  wind.paint(dt)
  ctx.drawImage(atmosphere, 0, 0)
  plate.draw(t, subject, !!departure, departure)
  ctx.restore()
  if (!clean) {
    const veil = ctx.createLinearGradient(0, height * 0.7, 0, height)
    veil.addColorStop(0, '#06162900')
    veil.addColorStop(1, '#061527a6')
    fill(0, 0, width, height, veil)
    pictureText()
  }
  if (fade > 0) {
    ctx.save()
    ctx.globalAlpha = ease(fade)
    ctx.drawImage(prev, 0, 0, width, height)
    ctx.restore()
  }
  $('bar').style.transform =
    'scaleX(' + (autoplay ? (played + elapsed / chapter) / 4 : 0) + ')'
}
function freeze() {
  prev.width = width
  prev.height = height
  prev.getContext('2d').drawImage(canvas, 0, 0)
  fade = paused ? 0 : 1
}
function change(i) {
  if (!ready || i === which) return
  autoplay = false
  waiting = -1
  freeze()
  prepare(i)
  words = subject = Number(paired)
  labels()
  render(0)
}
function setFriend(value) {
  if (paired === value) return
  paired = value
  if (paused) {
    subject = words = Number(paired)
    departure = null
  } else if (which === 1 && (!value || departure)) {
    const pose = boatPose(t, subject, departure)
    departure =
      !value && !departure && subject === 0
        ? null
        : { ...pose, q: 0, returning: value }
  } else if (which === 3 && !value && subject > 0) {
    departure = { p: subject, q: 0 }
  } else if (which === 3 && departure && value) {
    subject = departure.p
    departure = { ...departure, returning: true }
  } else departure = value || subject === 0 ? null : { q: 0 }
  labels()
}
function begin(i, cycle) {
  freeze()
  prepare(i)
  paired = false
  words = subject = 0
  elapsed = 0
  waiting = 1.75
  autoplay = cycle
  labels()
  render(0)
}
function step(dt) {
  t += dt
  fade = Math.max(0, fade - dt / 0.78)
  if (autoplay) {
    elapsed += dt
    if (elapsed >= chapter - 1e-6) {
      if (played === 3) {
        autoplay = false
        labels()
      } else {
        played++
        begin((which + 1) % 4, true)
        return
      }
    }
  }
  if (waiting >= 0) {
    waiting -= dt
    if (waiting <= 0) {
      waiting = -1
      setFriend(true)
    }
  }
  const rate = paired ? 1 / plates[which].seconds : -1 / 3.7
  subject = sat(subject + dt * rate)
  if (departure) {
    if (which === 3 && departure.returning) {
      departure.q = sat(departure.q - dt / 1.45)
      if (departure.q === 0) departure = null
    } else {
      departure.q = sat(departure.q + dt / (departure.returning ? 2.4 : 3.7))
      if (departure.returning && departure.q === 1) {
        subject = 1
        departure = null
      } else if (
        departure.q === 1 ||
        (which !== 1 && which !== 3 && subject === 0)
      )
        departure = null
    }
  }
  words = sat(words + ((paired ? 1 : -1) * dt) / 0.285)
  render(dt)
}
function tick(now) {
  frame = 0
  if (paused || document.hidden) return
  if (!last || now - last >= 32) {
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
  if (!paused && !document.hidden) frame = requestAnimationFrame(tick)
}
$('show').onclick = () => {
  if (!ready) return
  if (autoplay) {
    autoplay = false
    waiting = -1
    labels()
    render(0)
    return
  }
  played = 0
  play(true)
  begin(which, true)
}
$('presence').onclick = () => {
  if (!ready) return
  waiting = -1
  autoplay = false
  fade = 0
  setFriend(!paired)
  render(0)
}
$('pause').onclick = () => play(paused)
$('clean').onclick = () => {
  clean = !clean
  fade = 0
  labels()
  if (ready) render(0)
}
$('replay').onclick = () => {
  if (ready) {
    play(true)
    begin(which, false)
  }
}
function interact(e) {
  if (!ready || paused) return
  const b = canvas.getBoundingClientRect()
  const x = (((e.clientX - b.left) * width) / b.width - crop.left) / crop.scale
  const y = (((e.clientY - b.top) * height) / b.height - crop.top) / crop.scale
  wind.steer(x, y, 1)
}
canvas.onclick = interact
canvas.onpointermove = e => {
  if (e.buttons === 1) interact(e)
}
canvas.onkeydown = e => {
  if (['Enter', ' '].includes(e.key)) {
    e.preventDefault()
    if (!paused && ready && !e.repeat)
      wind.steer(
        ...[
          [610, 296],
          [719, 264],
          [597, 196],
          [865, 200],
        ][which],
        1,
      )
  }
}
document.addEventListener('visibilitychange', () => {
  if (ready) play(!paused)
})
motion.addEventListener('change', () => {
  if (!ready) return
  autoplay = false
  waiting = -1
  words = subject = Number(paired)
  fade = 0
  departure = null
  play(!motion.matches)
  render(0)
})
window.addEventListener('resize', () => {
  if (ready) {
    fit()
    render(0)
  }
})
Promise.all([...deck.map(d => d.image.decode()), document.fonts.ready])
  .then(() => {
    fit()
    prepare(0)
    ready = true
    render(0)
    play(!paused)
  })
  .catch(() => {
    $('hint').textContent = '画面载入失败，请重新打开文件。'
  })
