const { sin, cos, sqrt, PI, exp, abs, min, max, hypot } = Math
const bell = d => exp(-(d * d))
const limit = (x, a, b) => max(a, min(b, x))
const damp = (from, to, speed, dt) => lerp(from, to, 1 - exp(-speed * dt))

// The simulation stays in artwork pixels across crops. The brush, the people
// and the slow atmosphere share one time source, independent of the input rate.
function makeScene(ctx, image, id, count) {
  const w = image.naturalWidth,
    h = image.naturalHeight
  const mist = document.createElement('canvas')
  mist.width = w
  mist.height = h
  const sky = createLandscape(mist, id, null),
    air = sky.weather
  const fog = mist.getContext('2d')
  const ink = brushes(ctx)
  const { glow, dot, line } = ink
  const seats = companyMotion(id, count - 1)
  const contact = {
    x: w / 2,
    y: h / 2,
    toX: w / 2,
    toY: h / 2,
    power: 0,
    strength: 0,
    age: 10,
    dir: -1,
    dx: -1,
  }
  const wake = []
  let t = 0,
    skyDt = 0,
    first = true,
    stamp = -1,
    arc = 0.21
  const waterClip = new Path2D(
    'M0 447L169 398L340 354L457 358L371 325L341 303L583 300L639 292H1024V512H0Z',
  )

  function stroke(x, y, amount) {
    const a = contact
    if (a.age > 0.45) {
      a.x = x
      a.y = y
      a.dx = -1
    } else if (abs(x - a.toX) > 1.2) a.dx = Math.sign(x - a.toX)
    a.toX = x
    a.toY = y
    a.strength = amount
    a.age = 0
    if (id === 'coast' || id === 'dune') {
      const last = wake[wake.length - 1]
      const water = id === 'coast'
      const ly = water ? limit(y, 312, 487) : y
      if (
        !last ||
        (t - stamp > 0.042 && hypot(x - last.x, ly - last.y) > 23) ||
        t - stamp > 0.34
      ) {
        wake.push({
          x,
          y: ly,
          dir: a.dx,
          start: t,
          magnitude: amount * (water && y < 285 ? 0.48 : 1),
        })
        if (wake.length > 12) wake.shift()
        stamp = t
      }
    }
    sky.steer(x, y, amount * (id === 'dune' ? 0.4 : 0.92))
  }
  function tide(x, y) {
    let sum = 0
    for (const a of wake) {
      const age = t - a.start
      const d = hypot((x - a.x) * 0.86, (y - a.y) * 2.7)
      const delta = (age * 208 - d) / 32
      sum += a.magnitude * bell(delta / 2) * cos(delta * 2) * exp(-age * 1.35)
    }
    return Math.tanh(sum * 1.45)
  }
  function breeze(x) {
    const a = contact
    const distance = (x - a.x) * a.dir
    return a.dir * a.power * (0.18 + 0.82 * bell((distance - 37) / 147))
  }
  const company = {
    mountains: windows,
    coast: sails,
    dune: walkers,
    night: stars,
  }[id]({ ...ink, tide, breeze })
  // On a small screen the light should peek out from either side of a thumb.
  function valley(a, p) {
    const x = a.x,
      y = limit(a.y, 224, 353)
    const k = a.power
    if (k > 0.001) {
      ctx.save()
      ctx.globalCompositeOperation = 'screen'
      glow(x, y, 160, 61, '#fff2bb', 0.52 * k)
      ctx.translate(x, y)
      ctx.rotate(0.38)
      glow(7, -46, 85, 167, '#ffdc93', 0.31 * k)
      ctx.restore()
      ctx.save()
      ctx.translate(x, 344)
      ctx.rotate(-0.15)
      glow(0, 0, 116, 55, '#ffe18b', 0.31 * k)
      ctx.restore()
    }
    const warm = ease(p / 0.39)
    if (warm) {
      glow(759, 288, 63, 25, '#ffb957', warm * 0.22)
      glow(756, 292, 27, 4, '#ffbd5c', warm * 0.4)
    }
  }
  function clearFog(x, y, strength) {
    if (strength < 0.005) return
    fog.save()
    fog.globalCompositeOperation = 'destination-out'
    fog.translate(x, y)
    fog.scale(1, 0.56)
    const fade = fog.createRadialGradient(0, 0, 12, 0, 0, 163)
    fade.addColorStop(0, 'white')
    fade.addColorStop(1, '#ffffff00')
    fog.fillStyle = fade
    fog.globalAlpha = strength
    fog.fillRect(-165, -165, 330, 330)
    fog.restore()
  }
  function ripples(a) {
    if (a.power < 0.001 && !wake.length) return
    ctx.save()
    ctx.clip(waterClip)
    ctx.lineCap = 'round'
    const u = limit(a.y, 315, 476)
    glow(a.x, u, 142, 23, '#ffd88d', 0.48 * a.power)
    for (const z of wake) {
      const age = t - z.start
      const strength = z.magnitude * exp(-2.3 * age)
      const x = z.x - age * 12,
        y = z.y + age * 8
      if (strength < 0.024) continue
      const r = 11 + age * 199
      // Oblique, broken crescents. Only the crests facing the sun catch light.
      for (let i = 0; i < 23; i++) {
        const noise = seed(i + 77 + Math.floor(z.x))
        const angle = 2 * PI * noise
        const px = x + cos(angle) * r
        const py = y + sin(angle) * r * 0.253 + sin(1.7 * i + age * 6) * 1.3
        const length = (2 + 9 * seed(i + 6)) * (1 + age * 0.5)
        const sun = bell((px - 712) / 154)
        ctx.globalAlpha =
          strength *
          (0.38 + 0.52 * sun) *
          (0.54 + 0.46 * sin(age * 16 + noise * 31) ** 2)
        line(px, py + 2, px + length, py + 1.8, '#543d35', 1)
        glow(
          px + length * 0.45,
          py,
          length * 1.2,
          2.4,
          '#ffe5a8',
          ctx.globalAlpha * 0.9,
        )
        line(
          px,
          py,
          px + length,
          py + noise * 1.6 - 0.8,
          '#ffe4ac',
          0.77 + noise * 0.44,
        )
      }
      ctx.globalAlpha = 1
      glow(x, y, r + 26, 10 + 14 * age, '#ffb347', strength * 0.34)
    }
    ctx.restore()
  }
  function sand(a) {
    ctx.save()
    const ridge = x =>
      x < 520 ? 214 - (x - 520) * 0.25 : 214 - (x - 520) * 0.255
    for (const s of wake) {
      const age = t - s.start
      const k = s.magnitude * exp(-2.7 * age)
      const x = s.x + age * s.dir * 119,
        y = ridge(x)
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(-0.244)
      glow(0, 5, 100, 18, '#ffe7ae', 0.77 * k)
      glow(14 * s.dir, -8 - 20 * age, 96, 19, '#fff3ca', 0.58 * k)
      ctx.restore()
      for (let i = 0; i < 42; i++) {
        const life = age / (0.55 + seed(i + 701) * 0.72)
        if (life >= 1) continue
        const px =
          x + (seed(i) - 0.5) * 80 + s.dir * (life * 58 + 10) * seed(i + 11)
        const py =
          ridge(px) +
          seed(97 + i) * 10 -
          4 -
          sin(PI * life) * (10 + seed(i + 49) * 44)
        ctx.globalAlpha = k * (1 - life) * 0.77
        line(
          px,
          py,
          px + 1 + s.dir * 3.5 * seed(i + 70),
          py - 0.66,
          '#fff4d1',
          0.5 + seed(i + 56) * 0.86,
        )
      }
      ctx.globalAlpha = 1
    }
    if (a.power > 0.005) {
      const y = max(ridge(a.x) + 9, a.y)
      ctx.translate(a.x, y)
      ctx.rotate(-0.25)
      glow(0, 0, 142, 21, '#ffdf99', a.power * 0.36)
    }
    ctx.restore()
  }
  function eclipse(a, p) {
    const dx = (a.x - 632) * 0.033 * a.power,
      dy = (a.y - 314) * 0.022 * a.power
    ctx.save()
    for (let i = 0; i < 56; i++) {
      const z = 0.25 + 0.75 * seed(i + 66)
      const x = seed(i + 220) * 1200 - dx * z,
        y = seed(i + 94) * 373 - dy * z
      if (hypot(x - 632, y - 314) < 253) continue
      ctx.globalAlpha = (0.27 + 0.24 * cos(i + t)) * (0.42 + a.power * z)
      dot(x, y, z + 0.38, z + 0.38, '#c7e0ff')
    }
    ctx.globalAlpha = 1
    const answer = ease((p - 0.36) / 0.42) * (1 - ease((p - 0.78) / 0.22))
    glow(
      337 + 12 * sin(t * 0.079),
      193 + cos(t * 0.112) * 5,
      38,
      38,
      '#ffe4a1',
      0.67 * answer,
    )
    ctx.globalCompositeOperation = 'lighter'
    const x = 632 + 242 * cos(air.edgeAngle),
      y = 314 + 242 * sin(air.edgeAngle)
    glow(x, y, 154, 4, '#fcc080', 0.65 * a.power)
    glow(x, y, 72, 65, '#ffa753', 0.52 * a.power)
    glow(835 + dx, 472 + dy, 187, 46, '#ff9853', 0.35 * a.power * (0.68 + arc))
    ctx.restore()
  }
  function paint(dt, view, held) {
    t += dt
    seats.advance(dt)
    const a = contact
    if (!held) a.age += dt
    a.power = damp(
      a.power,
      a.strength * (1 - ease((a.age - 0.12) / 1.25)),
      21,
      dt,
    )
    a.x = damp(a.x, a.toX, 32, dt)
    a.y = damp(a.y, a.toY, 32, dt)
    a.dir = damp(a.dir, a.dx, 9, dt)
    while (wake.length && t - wake[0].start > 1.48) wake.shift()
    const p = seats.seats[1].progress
    const opening = ease(p / 0.29)
    skyDt += dt
    // Expensive water synthesis is limited to 24 Hz. Touch strokes and
    // characters are composited at display cadence on the visible crop.
    if (first || skyDt >= (id === 'coast' ? 1 / 24 : 1 / 60) - 0.001 || !dt) {
      if (id === 'night') {
        const aim = limit((a.y - 234) / 315 + (a.x - 780) / 1520, -0.62, 0.42)
        arc = damp(arc, aim, 20, skyDt)
        air.angle = arc
        air.edgeAngle = lerp(
          air.edgeAngle,
          arc,
          a.power * (1 - exp(-skyDt * 20)),
        )
      }
      if (held) air.age = 0
      sky.paint(skyDt)
      if (id === 'mountains') {
        clearFog(a.x, limit(a.y, 223, 351), a.power)
        clearFog(759, 284, opening * 0.85)
      }
      skyDt = 0
      first = false
    }
    ctx.save()
    ctx.setTransform(view.s, 0, 0, view.s, -view.x * view.s, -view.y * view.s)
    ctx.drawImage(image, 0, 0)
    ctx.drawImage(mist, 0, 0)
    if (id === 'mountains') valley(a, p)
    if (id === 'coast') ripples(a)
    if (id === 'dune') sand(a)
    if (id === 'night') eclipse(a, p)
    // The window starts warming while the first veil of fog moves away.
    if (id === 'mountains') {
      const friends = seats.seats.slice()
      friends[1] = { ...friends[1], progress: 1 - (1 - p) ** 2.6 }
      company(t, friends)
    } else company(t, seats.seats)
    ctx.restore()
  }
  return { paint, stroke, contact, seats, w, h }
}
