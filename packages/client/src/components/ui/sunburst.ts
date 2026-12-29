// 从金色、铜色到蓝紫色，内外两侧的星轨在不同时间冷却。
const colors = [
  '#fff8d4',
  '#ffe49b',
  '#ffc275',
  '#f8a35d',
  '#ed7e52',
  '#de5b5a',
  '#ce4b69',
  '#ac5083',
  '#815d9e',
  '#7968c4',
  '#7074bd',
  '#818ed4',
]
const jets = [0.19, 0.87, 0.87, 2.35, 3.68, 4.9]
const groups = 16

export function eclipseFlash(spread: number, position: number) {
  return Math.max(0, 1 - Math.abs(spread - 0.129) * 13) * position
}

export function createSunburst(canvas: HTMLCanvasElement, pixels: number) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  // 半径为绘制单位，画布只覆盖开关附近。小尺寸保留抗锯齿，大尺寸限制像素开销。
  const size = Math.max(240, Math.min(900, Math.ceil(pixels)))
  canvas.width = canvas.height = size
  const unit = size / 10
  ctx.setTransform(unit, 0, 0, unit, size / 2, size / 2)

  // 每束内的粒子共用角速度、延时和颜色，一束只描边一次。
  const bundles = Array.from({ length: groups }, (_, i) => {
    const count = Math.round(Math.min(145, size / 5))
    const rays = Array.from({ length: count }, (_, j) => {
      const origin = jets[j % jets.length]! + (Math.random() - 0.5) * 1.4
      return {
        x: Math.cos(origin),
        y: Math.sin(origin),
        speed: 3 + Math.random() * 16,
        trail: 0.0055 + Math.random() * 0.02,
      }
    })
    return {
      rays,
      delay: (i % 8) * 0.011 + (i >= 8 ? 0.005 : 0),
      rotation: 2.1 + (i % 3) * 0.32,
      tint: i % 5,
    }
  })

  const corona = ctx.createRadialGradient(0, 0, 0.96, 0, 0, 1.75)
  corona.addColorStop(0, '#fffbe800')
  corona.addColorStop(0.06, '#fffbe8')
  corona.addColorStop(0.1, '#fff4e596')
  corona.addColorStop(0.35, '#ffdfd337')
  corona.addColorStop(1, '#ffe7de00')
  const bead = ctx.createRadialGradient(1, 0, 0, 1, 0, 2.68)
  bead.addColorStop(0, '#fff')
  bead.addColorStop(0.032, '#fff6ca')
  bead.addColorStop(0.13, '#ffcd8c98')
  bead.addColorStop(0.5, '#ff88513e')
  bead.addColorStop(1, '#ff874000')

  const clear = () => ctx.clearRect(-5, -5, 10, 10)
  return {
    clear,
    paint(t: number, outward: boolean, position: number) {
      clear()
      ctx.globalCompositeOperation = outward ? 'lighter' : 'source-over'
      for (const { rays, delay, rotation, tint } of bundles) {
        const age = t - delay
        if (age <= 0) continue
        const travel = age / (1 + age * 1.3)
        const speedFactor = 1 / (1 + age * 1.3) ** 2
        const lengthFactor = (1 - t * 0.7) * (1 + Math.min(age * 2, 0.42))
        const angle = age * rotation
        const sin = Math.sin(angle)
        const cos = Math.cos(angle)
        const cool = Math.floor(age * (outward ? 15 : 12) + tint - 1.35)
        ctx.strokeStyle =
          colors[Math.min(colors.length - 1, Math.max(0, cool))]!
        ctx.lineWidth = (0.011 + 0.0026 * tint) * (1 - t * 0.31)
        ctx.globalAlpha =
          Math.min(1, age * 32, (1 - t) * 2.4) * (outward ? 0.86 : 0.68)
        ctx.beginPath()
        for (const ray of rays) {
          // 沿日轮的切线抛出，尾迹方向取抛射速度与旋转速度的合成。
          const distance = ray.speed * travel
          if (distance > 4.9) continue
          const u = ray.x * cos + ray.y * sin
          const v = ray.y * cos - ray.x * sin
          const x = u + distance * v
          const y = v - distance * u
          const velocity = ray.speed * speedFactor
          const tail = ray.trail * lengthFactor
          ctx.moveTo(x, y)
          ctx.lineTo(
            x - tail * (velocity * v + rotation * y),
            y + tail * (velocity * u + rotation * x),
          )
        }
        ctx.stroke()
      }
      // 月球遮住后方的火花，只有日冕和合拢瞬间的高光照在月面上。
      if (position < 1) {
        ctx.globalCompositeOperation = 'destination-out'
        ctx.globalAlpha = 1
        ctx.fillStyle = '#000'
        ctx.beginPath()
        ctx.arc((position - 1) * 2.5, 0, 1, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.globalCompositeOperation = 'source-over'
      if (outward) {
        ctx.globalAlpha =
          Math.min(1, Math.max(0, (position - 0.92) * 14), t * 8) * (1 - t)
        ctx.fillStyle = corona
        ctx.fillRect(-2, -2, 4, 4)
        ctx.globalAlpha = eclipseFlash(t, position)
        ctx.fillStyle = bead
        ctx.fillRect(-2, -3, 6, 6)
      }
    },
  }
}
