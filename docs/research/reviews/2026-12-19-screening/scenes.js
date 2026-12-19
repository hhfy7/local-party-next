// 研究原型共用的候场绘图和 12 秒样片。只负责绘制，人数和可播放状态由房间提供。
function makeScreeningArt(views, prefs, elapsedFor, advance) {
  let clock = 0,
    justJoined = 0,
    step = 0,
    raf = 0,
    last = 0,
    running = false
  const duration = 12,
    PI = Math.PI,
    TAU = 2 * PI
  const lerp = (a, b, f) => a + (b - a) * f
  const clamp = n => Math.min(1, Math.max(0, n))
  const smooth = n => clamp(n) * clamp(n) * (3 - 2 * clamp(n))
  const rng = n => {
    const v = Math.sin(n * 128.71 + 98) * 3924.621
    return v - Math.floor(v)
  }
  const fit = (canvas, dpr = 1) => {
    const w = Math.round(canvas.clientWidth * dpr),
      h = Math.round(canvas.clientHeight * dpr)
    if (w && h && (w !== canvas.width || h !== canvas.height)) {
      canvas.width = w
      canvas.height = h
    }
  }
  function dot(c, x, y, r, color) {
    c.beginPath()
    c.arc(x, y, r, 0, TAU)
    c.fillStyle = color
    c.fill()
  }
  function halo(c, x, y, r, rgb, intensity) {
    if (r <= 0) return
    const g = c.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, 'rgba(' + rgb + ',' + intensity + ')')
    g.addColorStop(0.3, 'rgba(' + rgb + ',' + intensity * 0.31 + ')')
    g.addColorStop(1, 'rgba(' + rgb + ',0)')
    c.fillStyle = g
    c.fillRect(x - r, y - r, 2 * r, 2 * r)
  }
  function streak(c, x, y, size, opacity) {
    c.save()
    c.translate(x, y)
    c.globalAlpha = clamp(opacity)
    c.beginPath()
    c.moveTo(-size, 0)
    c.quadraticCurveTo(0, 0, 0, -size * 1.55)
    c.quadraticCurveTo(0, 0, size, 0)
    c.quadraticCurveTo(0, 0, 0, size * 1.55)
    c.quadraticCurveTo(0, 0, -size, 0)
    c.fillStyle = '#fffce8'
    c.fill()
    c.restore()
  }
  function gull(c, x, y, s, turn, t, light) {
    c.save()
    c.translate(x, y)
    c.rotate(turn)
    c.scale(s, s)
    c.fillStyle = light ? '#fffdf1' : '#23394c'
    const flap =
      Math.sin(t * 4.1 + 0.8 * Math.cos(t * 2.1)) *
      Math.max(0.08, Math.cos(t * 0.94))
    for (const side of [-1, 1]) {
      c.save()
      c.scale(side, 1)
      c.beginPath()
      c.moveTo(0, 1.2)
      c.quadraticCurveTo(5, -6 + flap * 5, 10, -5 + flap * 6)
      c.quadraticCurveTo(13, -5 + flap * 7, 20, -2 + flap * 13)
      c.quadraticCurveTo(14, -3 + flap * 7, 10, -2 + flap * 6)
      c.quadraticCurveTo(6, -2 + flap * 5, 1, 2.4)
      c.closePath()
      c.fill()
      c.restore()
    }
    c.beginPath()
    c.moveTo(-1, -1)
    c.lineTo(2, 0)
    c.lineTo(1, 3)
    c.lineTo(3, 5)
    c.lineTo(-3, 5)
    c.lineTo(-1, 2)
    c.fill()
    c.restore()
  }
  const layers = views.map((v, i) => {
    const screen = v.querySelector('.landscape'),
      cv = v.querySelector('.air'),
      ctx = cv.getContext('2d')
    const a = {
      screen,
      cv,
      ctx,
      x: 0.36,
      y: 0.32,
      tx: 0.36,
      ty: 0.32,
      until: 0,
      pulses: [],
      trail: [],
      scene: 'day',
      i,
    }
    function target(e, press) {
      if (
        e.target.closest('button, input, a, select') ||
        !prefs.motion ||
        screen.classList.contains('show-film')
      )
        return
      const b = screen.getBoundingClientRect()
      a.tx = clamp((e.clientX - b.left) / b.width)
      a.ty = clamp((e.clientY - b.top) / b.height)
      a.until = clock + (press ? 2.2 : 1.2)
      if (press) {
        a.pulses.push({ x: a.tx, y: a.ty, t: clock })
        a.pulses = a.pulses.slice(-4)
      }
      wake()
    }
    screen.addEventListener('pointermove', e => {
      if (e.pointerType === 'mouse') target(e, false)
    })
    // 原生滚动与拖放都不应触发点按光效。
    screen.addEventListener('click', e => target(e, true))
    return a
  })
  function sky(a, t, dt) {
    const { cv, ctx: c, scene, i } = a,
      w = cv.width,
      h = cv.height,
      unit = w / 600
    c.clearRect(0, 0, w, h)
    const active = a.until > clock
    const toward = active ? 1 : 0
    const targetX = toward ? a.tx : 0.43 + 0.15 * Math.sin(t * 0.32 + i)
    const targetY = toward ? a.ty : 0.3 + 0.075 * Math.cos(t * 0.53 + i)
    const speed = 1 - Math.exp(-dt * (active ? 7.3 : 1.7))
    const old = a.x
    a.x = lerp(a.x, targetX, speed)
    a.y = lerp(a.y, targetY, speed)
    const x = a.x * w,
      y = a.y * h
    const scale = Math.max(w / 1200, h / 800),
      sx = n => (w - 1200 * scale) * 0.57 + n * scale,
      sy = n => (h - 800 * scale) * 0.5 + n * scale
    const angle = Math.max(-0.44, Math.min(0.44, (a.x - old) * 45))
    const joined =
      step > 0 ? (prefs.motion ? smooth((clock - justJoined) * 1.18) : 1) : 0
    c.save()
    if (scene === 'day') {
      c.globalCompositeOperation = 'screen'
      for (let n = 0; n < 155; n++) {
        let px = rng(n) * w,
          py = (0.652 + 0.307 * rng(n + 600)) * h
        const glow =
          Math.max(0, Math.sin(t * (0.85 + rng(n) * 2.3) + n * 5)) ** 12
        if (glow > 0.05 && px < sx(440 + (py - sy(633)) * 0.3))
          streak(c, px, py, (1 + 3 * rng(n + 14)) * unit, glow * 0.9)
      }
      c.restore()
      c.save()
      for (let n = 0; n < 4; n++) {
        let px = (((t * 0.018 + n * 0.083 + 0.72) % 1.28) - 0.13) * w
        gull(
          c,
          px,
          h * (0.23 + 0.08 * Math.sin(n * 2 + t * 0.46)),
          unit * (0.21 + 0.05 * (n % 2)),
          Math.cos(t * 0.8 + n) * 0.23,
          t + n,
          false,
        )
      }
      const s = unit * (1.12 + 0.08 * Math.sin(t))
      c.save()
      c.globalCompositeOperation = 'screen'
      const lx = sx(819),
        ly = sy(314)
      const angleToBird = Math.atan2(y - ly, -Math.max(85 * unit, lx - x))
      c.translate(lx, ly)
      c.rotate(angleToBird)
      const beam = c.createLinearGradient(0, 0, unit * 350, 0)
      beam.addColorStop(0, 'rgba(255,225,141,' + (active ? 0.67 : 0.26) + ')')
      beam.addColorStop(1, 'rgba(255,238,172,0)')
      c.fillStyle = beam
      c.beginPath()
      c.moveTo(0, 0)
      c.lineTo(unit * 350, unit * 28)
      c.lineTo(unit * 350, -unit * 28)
      c.fill()
      halo(c, 0, 0, unit * (active ? 52 : 28), '255,186,94', 0.92)
      c.restore()
      c.shadowBlur = unit * 5
      c.shadowColor = '#02356785'
      c.shadowOffsetY = unit

      gull(c, x, y, s, angle + 0.11 * Math.sin(t * 1.6), t, true)
      if (step > 0)
        gull(
          c,
          x + unit * (50 + 10 * Math.sin(t)) + (1 - joined) * w,
          y +
            unit * (24 + 13 * Math.cos(t * 0.95)) -
            Math.sin(joined * PI) * h * 0.13,
          s * 0.76,
          -0.12 + angle + Math.sin(joined * 2 * PI) * 0.25,
          t + 1.4,
          true,
        )
    } else if (scene === 'night') {
      c.globalCompositeOperation = 'lighter'
      for (let n = 0; n < 116; n++) {
        const px = rng(n) * w,
          py = rng(n + 501) * h * 0.6
        if (Math.hypot(px - sx(632), py - sy(314)) < 243 * scale) continue
        const k = 0.5 + 0.5 * Math.sin(t * (0.4 + rng(n + 42)) + n)
        if (n % 12 === 0) streak(c, px, py, (1 + 4 * k) * unit, 0.9 * k)
        else
          dot(
            c,
            px,
            py,
            (0.22 + k * 0.72) * unit,
            'rgba(219,235,255,' + (0.15 + k * 0.68) + ')',
          )
      }
      const phase = Math.sin(t * 0.27 + 0.75) * 0.35 + 0.72
      const shineX = sx(632 + 245 * Math.cos(phase)),
        shineY = sy(314 + 245 * Math.sin(phase))
      halo(c, shineX, shineY, 90 * scale, '255,159,70', 0.86)
      c.save()
      c.translate(shineX, shineY)
      c.scale(1, 0.023)
      halo(c, 0, 0, scale * 300, '255,213,151', 0.88)
      c.restore()
      a.trail.push([x, y, t])
      a.trail = a.trail.filter(p => t - p[2] < 0.69).slice(-46)
      for (const [px, py, then] of a.trail) {
        const alpha = clamp(1 - (t - then) / 0.69)
        dot(
          c,
          px,
          py,
          Math.max(0.1, 1.9 * unit * alpha),
          'rgba(255,184,111,' + alpha * 0.24 + ')',
        )
      }
      halo(c, x, y, 44 * unit, '255,161,88', 0.65)
      streak(c, x, y, 8 * unit, 1)
      if (step > 0) {
        const bx = x + unit * 38 * Math.cos(t * 1.8) + (1 - joined) * w * 0.9,
          by = y + unit * 21 * Math.sin(t * 1.8)
        halo(c, bx, by, 34 * unit, '149,203,255', 0.73)
        streak(c, bx, by, 6 * unit, 1)
      }
    } else {
      c.globalCompositeOperation = 'screen'
      halo(c, x, y, w * 0.24, '255,214,139', 0.26)
      for (let n = 0; n < 90; n++) {
        const px = (rng(n + 89) * 1.1 + 0.028 * Math.sin(t * 0.43 + n)) * w,
          py = ((rng(n) + 1 - ((t * 0.016) % 1)) % 1) * h
        const k = 0.45 + 0.45 * Math.sin(n * 2.3 + t * 0.74)
        dot(
          c,
          px,
          py,
          unit * (0.7 + 1.6 * rng(n + 18)),
          'rgba(255,225,157,' + k * 0.8 + ')',
        )
      }
      for (let n = 0; n < 2 + (step ? 1 : 0); n++)
        gull(
          c,
          x + n * 19 * unit,
          y + Math.sin(t * 0.6 + n) * 17 * unit,
          unit * 0.32,
          angle,
          t + n,
          false,
        )
    }
    c.restore()
    a.pulses = a.pulses.filter(p => clock - p.t < 1.32)
    for (const p of a.pulses) {
      const u = (clock - p.t) / 1.32
      c.save()
      c.globalCompositeOperation = 'screen'
      halo(
        c,
        p.x * w,
        p.y * h,
        w * (0.08 + u * 0.3),
        '255,211,154',
        0.5 * (1 - u) ** 2,
      )
      if (scene === 'night') {
        const X = p.x * w,
          Y = p.y * h
        for (let n = 0; n < 3; n++) {
          const l = (1 - u) * w * (0.33 + n * 0.087)
          const xx = X + u * u * w * 0.1 + n * unit * 12,
            yy = Y + u * u * h * 0.08 - n * unit * 3
          const tail = c.createLinearGradient(xx, yy, xx + l, yy - l * 0.58)
          tail.addColorStop(0, 'rgba(255,233,195,' + 0.83 * (1 - u) + ')')
          tail.addColorStop(1, 'rgba(184,216,255,0)')
          c.beginPath()
          c.moveTo(xx, yy)
          c.lineTo(xx + l, yy - l * 0.58)
          c.strokeStyle = tail
          c.lineWidth = unit * 1.5
          c.stroke()
        }
      }
      for (let n = 0; n < 22; n++) {
        const arc = TAU * rng(n + 4),
          len = (1 - (1 - u) ** 3) * w * (0.035 + 0.15 * rng(n))
        streak(
          c,
          p.x * w + Math.cos(arc) * len,
          p.y * h + Math.sin(arc) * len * 0.64 - h * 0.08 * u,
          (1 - u) * unit * (3 + rng(n) * 3),
          1 - u,
        )
      }
      c.restore()
    }
  }
  // A short original landscape study. Both displays use the same playhead.
  const frame = document.createElement('canvas')
  frame.width = 880
  frame.height = 440
  const g = frame.getContext('2d')
  function paintFilm(t, title) {
    const W = 880,
      H = 440,
      u = t / duration,
      travel = smooth(u),
      sunX = 534 - 164 * travel,
      sunY = 190 - 92 * Math.sin(PI * u)
    const bg = g.createLinearGradient(0, 0, 0, 400)
    bg.addColorStop(0, '#0b153c')
    bg.addColorStop(0.38, '#495584')
    bg.addColorStop(0.69, '#ec8981')
    bg.addColorStop(0.92, '#ffca85')
    bg.addColorStop(1, '#d25a56')
    g.fillStyle = bg
    g.fillRect(0, 0, W, H)
    for (let n = 0; n < 260; n++) {
      const alpha =
        (0.6 + 0.35 * Math.sin(n + t)) * clamp(1 - rng(n + 71) * 1.2)
      dot(
        g,
        rng(n) * W,
        rng(n + 71) * 250,
        0.2 + 1.1 * rng(n + 53),
        'rgba(255,238,216,' + alpha + ')',
      )
    }
    halo(g, sunX, sunY, 260, '255,158,93', 0.97)
    halo(g, sunX, sunY, 137, '255,219,147', 1)
    const sun = g.createLinearGradient(0, sunY - 75, 0, sunY + 75)
    sun.addColorStop(0, '#ffffe7')
    sun.addColorStop(1, '#ffb068')
    dot(g, sunX, sunY, 68 + travel * 16, sun)
    for (let n = 0; n < 24; n++) {
      const y = 155 + rng(n + 48) * 131,
        w = 135 + rng(n + 17) * 301,
        x = rng(n) * 1200 - 260 + t * (1 + rng(n) * 3)
      const wind = g.createLinearGradient(x, y, x + w, y)
      wind.addColorStop(0, '#ffaf8b00')
      wind.addColorStop(0.5, '#ffc39265')
      wind.addColorStop(1, '#e7908b00')
      g.fillStyle = wind
      g.fillRect(x, y, w, 1 + rng(n + 22) * 5)
    }
    for (let layer = 0; layer < 7; layer++) {
      const depth = layer / 6
      g.beginPath()
      g.moveTo(0, H)
      for (let x = 0; x <= W; x += 2) {
        const v = x + t * (1 + depth * depth * 53) + layer * 406
        let y =
          241 +
          layer * 29 +
          Math.sin(v * 0.009) * 32 +
          Math.sin(v * 0.025 + layer) * 10 +
          Math.sin(v * 0.072) * 3 +
          Math.sin(v * 0.132) * 2
        y -= Math.abs(x - 460) * (0.04 + depth * 0.105)
        y += Math.sin(v * 0.66) * 1.2
        g.lineTo(x, y)
      }
      const ridge = g.createLinearGradient(
        0,
        160 + layer * 29,
        0,
        323 + layer * 25,
      )
      ridge.addColorStop(
        0,
        [
          '#895e7f',
          '#755b7a',
          '#4e5075',
          '#35395b',
          '#202843',
          '#131c38',
          '#0a1227',
        ][layer],
      )
      ridge.addColorStop(
        1,
        [
          '#ffb471',
          '#f88979',
          '#bf6a76',
          '#89526a',
          '#434263',
          '#242940',
          '#0a1123',
        ][layer],
      )
      g.lineTo(W, H)
      g.closePath()
      g.fillStyle = ridge
      g.fill()
    }
    for (let n = 0; n < 5; n++) {
      const x = -110 + u * 1170 - n * 36
      gull(
        g,
        x,
        156 + 40 * Math.cos(u * 6 + n * 0.62) + n * 9,
        0.73 - 0.084 * n,
        Math.sin(t + n) * 0.2,
        t + n * 1.34,
        false,
      )
    }
    const fade = 1 - smooth((t - 1.5) / 1.4)
    if (fade > 0) {
      g.save()
      g.globalAlpha = fade
      g.shadowColor = '#222944'
      g.shadowBlur = 16
      g.fillStyle = 'white'
      g.textAlign = 'center'
      g.font = '600 49px "Songti SC",serif'
      g.fillText([...title].join('  '), W / 2, 322 + fade * 7)
      g.restore()
    }
  }
  let movieTitle = '逐光'
  function draw(dt) {
    for (const a of layers) {
      if (!a.screen.clientWidth) continue
      if (a.screen.classList.contains('show-film')) {
        const at = elapsedFor(a.i)
        paintFilm(at, movieTitle)
        const display = views[a.i].querySelector('.footage')
        display.getContext('2d').drawImage(frame, 0, 0)
        views[a.i].querySelector('.time').textContent =
          '00:' + String(Math.floor(at)).padStart(2, '0') + ' / 00:12'
        const progress = views[a.i].querySelector('.seek')
        progress.value = at
        progress.style.setProperty('--played', (at * 100) / 12 + '%')
      } else if (dt === 0 || prefs.motion) sky(a, clock, dt)
    }
  }
  function wake() {
    if (
      !raf &&
      !document.hidden &&
      (running ||
        (prefs.motion &&
          layers.some(
            l =>
              l.screen.clientWidth && !l.screen.classList.contains('show-film'),
          )))
    )
      raf = requestAnimationFrame(tick)
  }
  function tick(now) {
    raf = 0
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0
    last = now
    if (prefs.motion) clock += dt
    if (running) advance(dt)
    draw(dt)
    wake()
  }
  function resize() {
    for (const l of layers)
      if (l.screen.clientWidth) fit(l.cv, Math.min(2, devicePixelRatio))
    draw(0)
    wake()
  }
  function update(scene, together, title, isPlaying) {
    if (together && !step) justJoined = clock
    step = Number(together)
    movieTitle = title.replace(/\.[a-z0-9]+$/i, '').slice(0, 9)
    running = isPlaying
    for (const a of layers) {
      const variant = scene[a.i]
      if (a.scene !== variant) {
        a.trail = []
        a.pulses = []
      }
      a.scene = variant
      a.screen
        .querySelectorAll('[data-bg]')
        .forEach(el =>
          el.classList.toggle('current', el.dataset.bg === variant),
        )
    }
    resize()
  }
  const observer = new ResizeObserver(resize)
  layers.forEach(l => observer.observe(l.screen))
  document.addEventListener('visibilitychange', () => {
    last = 0
    wake()
  })
  function focus(i, len) {
    if (!prefs.motion) return
    const a = layers[i]
    a.tx = 0.68 + Math.min(1, len / 10) * 0.22
    a.ty = 0.36 + 0.07 * Math.cos(len)
    a.until = clock + 0.9
    if (!len) a.pulses = [{ x: a.tx, y: a.ty, t: clock }]
    wake()
  }
  const posters = new Map()
  function posterFor(name) {
    const t = name === '潮汐' ? 3.7 : name === '山那边' ? 8.3 : 0.2
    if (!posters.has(t)) {
      paintFilm(t, '')
      const cover = document.createElement('canvas')
      cover.width = 288
      cover.height = 144
      cover.getContext('2d').drawImage(frame, 0, 0, 288, 144)
      posters.set(t, cover.toDataURL('image/jpeg', 0.88))
    }
    return posters.get(t)
  }
  return { update, focus, redraw: () => draw(0), posterFor }
}
