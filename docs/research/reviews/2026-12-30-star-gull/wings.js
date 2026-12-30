import { observeEclipse } from '@/components/ui/eclipse'
import { brushes, ease, seed } from '@/features/room/company/brushes'

const ramp = (a, b, x) => ease((x - a) / (b - a))
const mix = (a, b, p) => a + (b - a) * p
const ivory = '#fff8d9'
const sky = '#9be3ff'

// The center, two elbows and two tips of the gull, with one star on
// each inner wing. Coordinates belong to the 1200 × 800 painting.
function flight(ctx) {
  const { dot, glow } = brushes(ctx)
  function star(x, y, r, power, tint) {
    glow(x, y, r * 10, r * 10, tint, power * 0.42)
    glow(x, y, r * 4, r * 4, tint, power * 0.8)
    ctx.fillStyle = tint
    ctx.beginPath()
    for (let k = 0; k < 8; k++) {
      const angle = (Math.PI * k) / 4
      const radius = r * (k % 2 ? 0.65 : 1 + 2.2 * power)
      ctx.lineTo(
        x + Math.cos(angle) * radius,
        y + Math.sin(angle) * radius * 1.35,
      )
    }
    ctx.fill()
    dot(x, y, r, r, '#fff')
  }

  function lighthouse(x, y, light) {
    ctx.save()
    ctx.globalAlpha = light / 10
    ctx.translate(818, 312)
    ctx.rotate(Math.atan2(y - 312, x - 818))
    const d = Math.hypot(y - 312, x - 818)
    const beam = ctx.createLinearGradient(0, 0, d * 1.65, 0)
    beam.addColorStop(0, '#ffe8a9ee')
    beam.addColorStop(0.55, '#ffe19642')
    beam.addColorStop(1, '#ffe8b300')
    ctx.fillStyle = beam
    for (let i = 1; i <= 14; i++) {
      const radius = (0.055 + i * 0.014) * d
      ctx.beginPath()
      ctx.moveTo(0, -2)
      ctx.lineTo(1.65 * d, -radius)
      ctx.lineTo(1.65 * d, radius)
      ctx.lineTo(0, 2)
      ctx.fill()
    }
    ctx.globalAlpha = light
    glow(0, 0, 54, 54, '#ffcf70', 0.45)
    ctx.restore()
  }

  return (p, origin, light, beat) => {
    ctx.clearRect(0, 0, 1200, 800)
    if (p < 0.2) return
    const climb = ramp(0.39, 0.76, p)
    const reveal = ramp(0.23, 0.5, p)
    const spread = ramp(0.41, 0.76, p)
    const x = mix(origin.x, 576, climb)
    const y =
      mix(origin.y, 242, climb) - 23 * Math.sin(Math.PI * climb) - beat * 9
    lighthouse(x, y, light)
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(-0.1 * light)
    ctx.globalAlpha = reveal * (0.46 + 0.54 * light)
    const size = mix(origin.size, 115, spread)
    const rise = mix(0.31, 0.42, spread) + beat * 0.19
    const drawLine = (path, color, width, alpha) => {
      ctx.save()
      ctx.globalAlpha *= alpha
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.stroke(path)
      ctx.restore()
    }
    for (const side of [-1, 1]) {
      ctx.save()
      ctx.scale(side * size, size)
      const tip = -0.11 - 0.35 * beat - 0.06 * spread
      const inner = -rise * 0.73
      const wing = new Path2D()
      wing.moveTo(0, 0)
      wing.quadraticCurveTo(0.32, -rise * 1.55, 0.59, -rise)
      wing.quadraticCurveTo(0.77, -rise, 1, tip)
      drawLine(wing, sky, 0.095, 0.16 * light)
      drawLine(wing, ivory, 0.066 * (1 - spread) + 0.013, light)
      const stars = [
        [0, 0],
        [0.28, inner],
        [0.59, -rise],
        [1, tip],
      ]
      const line = new Path2D()
      for (const [a, b] of stars) line.lineTo(a, b)
      drawLine(line, '#daeeff', 0.009, light * spread)
      // Fine trailing arcs peel away from the tips as the wings open.
      for (let i = 0; i < 3; i++) {
        const path = new Path2D()
        path.moveTo(0.075, 0.01 + i * 0.05)
        path.quadraticCurveTo(
          0.49,
          -rise * (1.43 - 0.18 * i),
          0.94 - i * 0.11,
          tip + i * 0.085,
        )
        drawLine(
          path,
          i ? sky : ivory,
          0.007,
          light * spread * (0.64 - i * 0.18),
        )
      }
      ctx.restore()
      for (let i = 0; i < 37; i++) {
        const f = seed(i + 71 * side)
        const sx = size * side * (f * 1.26 + 0.015)
        const sy =
          size *
          (-rise * Math.sin(f * 2.9) +
            (seed(i + side * 13) - 0.43) * (0.09 + f * 0.57))
        const r = 0.5 + seed(i + 85) ** 3 * 1.15
        ctx.save()
        ctx.globalAlpha *= light * spread * (0.3 + seed(i * 9) * 0.67)
        dot(sx, sy, r, r, i % 3 ? sky : ivory)
        ctx.restore()
      }
      const r = 1.2 + light * 1.3
      star(side * size * 0.28, inner * size, r * 0.85, light, sky)
      star(side * size * 0.59, -rise * size, r * 1.32, light, ivory)
      star(side * size, tip * size, r, light, sky)
    }
    star(0, 0, 1.42 + light * 2.3, light, ivory)
    ctx.restore()
  }
}

export function mountWings(scene) {
  const art = scene.querySelector('.screening-art')
  const plane = art.querySelector('.scene-plane')
  const canvas = document.createElement('canvas')
  canvas.className = 'wings'
  canvas.width = 1200
  canvas.height = 800
  plane.append(canvas)
  const draw = flight(canvas.getContext('2d'))
  let p = window.sky.position
  let frame = 0
  let origin
  let light = 0
  let fromNight = 0
  let active = p !== 0 && p !== 1
  function measure() {
    const box = plane.getBoundingClientRect()
    const lead = art
      .querySelector('.sky-flock > .sky-sprite')
      ?.getBoundingClientRect()
    const view = art.getBoundingClientRect()
    const scale = 1200 / box.width
    origin = {
      x:
        ((lead ? lead.left + lead.width / 2 : view.left + view.width * 0.39) -
          box.left) *
        scale,
      y:
        ((lead ? lead.top + lead.height / 2 : view.top + view.height * 0.31) -
          box.top) *
        scale,
      size: ((lead?.width ?? view.width * 0.074) * scale) / 2,
    }
  }

  function paint(power, beat = 0) {
    light = power
    art.style.setProperty('--bird', 1 - ramp(0.29, 0.43, p))
    art.style.setProperty('--beam', 1 - power)
    draw(p, origin, light, beat)
  }

  function awaken(tap) {
    cancelAnimationFrame(frame)
    const start = performance.now()
    const initial = light
    function tick(time) {
      const dt = time - start
      const power =
        (tap ? mix(initial, 1, ramp(0, 210, dt)) : 1) *
        (1 - ramp(520, 1650, dt))
      const beat = tap ? Math.sin((dt * Math.PI) / 375) * power : 0
      paint(power, beat)
      frame = power || dt < 520 ? requestAnimationFrame(tick) : 0
    }
    tick(start)
  }
  function trace(next, _, moving) {
    if (p === next && active === moving) return
    cancelAnimationFrame(frame)
    if (!active) {
      measure()
      fromNight = p === 1 ? 1 - light : 0
    }
    // Keep the light through the last frame. On a reversal take over
    // its current brightness, even if the preceding echo has not ended.
    const landed = active && !moving && next === 1 && p < 1
    p = next
    active = moving
    if (landed || (!moving && p === 1 && light > 0)) awaken(false)
    else paint(ramp(0.22, 0.6, p) * (1 - fromNight * ramp(0.84, 1, p)))
  }
  function touch(e) {
    if (p !== 1 || active || !e.isPrimary || e.button !== 0) return
    const box = plane.getBoundingClientRect()
    if (e.clientY < box.top + box.height * 0.63) awaken(true)
  }
  art.dataset.wing = ''
  measure()
  paint(active ? ramp(0.22, 0.6, p) : 0)
  scene.addEventListener('pointerdown', touch)
  const off = observeEclipse(trace)
  return () => {
    off()
    cancelAnimationFrame(frame)
    scene.removeEventListener('pointerdown', touch)
    delete art.dataset.wing
    art.style.removeProperty('--bird')
    art.style.removeProperty('--beam')
    canvas.remove()
  }
}
