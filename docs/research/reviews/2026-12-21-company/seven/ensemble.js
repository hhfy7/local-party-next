// Seats 1 and 2 keep the framing of the earlier two-person review.
// Each additional seat has its own depth, silhouette and point of entry.
const cottages = [
  // x, y, width, height, mirror, window count
  [537, 306, 17, 9, 1, 3],
  [638, 255, 13.5, 7, -1, 2],
  [508, 299, 11, 6, -1, 2],
  [706, 236, 9.7, 5.5, 1, 1],
  [604, 265, 14, 8, -1, 2],
]
function backHills(t, seats) {
  for (const [index, [x, y, w, h, side, windows]] of cottages.entries()) {
    const bright =
      ease((seats[index + 2].p - 0.1) / 0.7) *
      (0.93 + 0.07 * sin(t * 1.39 + index))
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(side, 1)
    glow(0, 0, w * 2.4, h * 1.18, '#143229', 0.58)
    glow(0, 2, w * 1.7, h * 0.55, '#162e22', 0.48)
    for (let i = 0; i < 7; i++) {
      const k = index * 13 + i
      const u = (seed(k) * 0.76 + 0.37) * w * (i % 2 ? 1 : -1)
      const size = h * (0.5 + seed(k + 5) * 1.07)
      pine(u, seed(k + 29) * 4, size, '#142e2855', k + 13)
    }
    ctx.save()
    ctx.scale(w, h)
    ctx.globalAlpha = 0.68
    path('M-.48 0V-.49L-.26 -.98H.28L.5 -.49V0Z', '#3c3328')
    path('M-.59 -.47L-.3 -1H.34L.56 -.47L.33 -.81L.1 -.47Z', '#202c27')
    line(-0.3, -0.99, 0.32, -0.99, '#dfae70', 0.045)
    ctx.restore()
    glow(-1, -2, w * 1.65, h * 1.23, '#ff9a31', 0.41 * bright)
    ctx.save()
    ctx.globalAlpha = bright
    for (let i = 0; i < windows; i++) {
      const left = w * ((i + 0.5) / windows - 0.5) * 0.78
      glow(left, -h * 0.28, h * 0.75, h * 0.69, '#ffad3e', 0.92)
      fill(left - w * 0.061, -h * 0.42, w * 0.12, h * 0.25, '#ffedac')
    }
    ctx.restore()
    glow(
      3 + sin(t * 0.17 + index) * 15,
      -5,
      44,
      14,
      '#dbd7bd',
      0.22 - 0.18 * bright,
    )
    ctx.restore()
  }
}
const fleet = [
  // distance to the sun, waterline and sail height break up the horizon
  [803, 296, 0.44, -1],
  [638, 293.5, 0.31, 1],
  [849, 292, 0.27, -1],
  [778, 291, 0.205, -1],
  [868, 290.5, 0.19, -1],
]
function sunset(t, seats) {
  ctx.save()
  ctx.clip(headland)
  for (let j = fleet.length - 1; j >= 0; j--) {
    const { p, q } = seats[2 + j]
    if (!p) continue
    const [x, y, k, dir] = fleet[j]
    const approach = 1 - (1 - p) ** 1.75
    const scale = k * (0.56 + 0.44 * approach) * (1 - 0.44 * q)
    const offset = sin(t * (0.092 + j * 0.007) + j * 2) * 4.6
    const px =
      x + offset + dir * ((approach - 1) * (j === 1 ? 51 : 26 + 6 * j) + 19 * q)
    const py = lerp(289, y, approach) - 2 * q
    const a = ease(p / 0.62) * (1 - ease(q)) * (0.89 - 0.061 * j)
    ctx.save()
    ctx.translate(px, py)
    ctx.scale(dir, 1)
    yacht(0, 0, scale, t, 1.87 * j + 1, j % 2 === 1, a)
    ctx.restore()
  }
  ctx.restore()
  const { p, q } = seats[1]
  const exit = q > 0 ? { ...boatPose(t, p, null), q } : null
  seaway(t, p, q > 0, exit)
}
// The line follows the actual crest, including the shallower part near x=530.
const slope = [
  248, 245, 242, 239, 236, 234, 231, 228, 226, 223, 221, 218, 216, 213, 211,
  209, 206, 204, 202, 200, 197, 195, 193, 191, 188, 186,
]
function sandHeight(x) {
  const f = (x - 395) / 10,
    j = Math.floor(f)
  return lerp(slope[j], slope[j + 1], f - j)
}
const hillMask = new Path2D(
  'M395 120H645V186' +
    slope
      .map((y, i) => 'L' + (395 + i * 10) + ' ' + y)
      .reverse()
      .join('') +
    'Z',
)
const walkers = [
  // end of trail, height, distance, coat and scarf
  [557, 0.79, 34, '#47322d', '#953417'],
  [537, 0.68, 32, '#644337', '#8c5131'],
  [493, 0.62, 25, '#423330', '#8d4d2f'],
  [477, 0.53, 24, '#73513b', '#ab5521'],
  [442, 0.465, 21, '#563c33', '#a64021'],
]
function caravan(t, seats) {
  for (let j = 4; j >= 0; j--) {
    const { p, leaving } = seats[j + 2]
    if (!p) continue
    const [end, size, route, coat, scarf] = walkers[j]
    const f = ease(p)
    const x = end - route * (1 - f)
    const ground = sandHeight(x)
    const height = size * (0.93 + 0.07 * f)
    const step = ease((1 - p) / 0.13)
    const distance = ((leaving ? 1 - f : f) * route) / height
    ctx.save()
    ctx.globalAlpha = 0.34 * ease((p - 0.56) / 0.35)
    path(
      'M' +
        (x - 2) +
        ' ' +
        ground +
        'l' +
        size * 18 +
        ' ' +
        size * 4 +
        'l' +
        -size * 13 +
        ' ' +
        -size * 4 +
        'Z',
      '#713a26',
    )
    ctx.restore()
    ctx.save()
    ctx.clip(hillMask)
    ctx.globalAlpha = 1 - j * 0.044
    figure(
      x,
      ground + 0.28 + (1 - ease(p / 0.75)) * size * 21,
      height,
      t,
      distance,
      step,
      leaving ? -1 : 1,
      coat,
      scarf,
    )
    ctx.restore()
    const puff = sin(((distance % 5.4) * PI) / 5.4)
    glow(x - puff * 6, ground, 12, 2, '#ffe3af', puff * step * 0.22 * f)
  }
  ridge(t, seats[1].p, seats[1].leaving)
}
const cluster = [
  [307, 132, 0.75, '#b6d4ff'],
  [423, 104, 0.61, '#ffdaa0'],
  [278, 172, 0.59, '#dfebff'],
  [475, 75, 0.53, '#a9ccff'],
  [352, 85, 0.48, '#fde4c2'],
]
function eclipse(t, seats) {
  for (const [j, [x, y, k, tint]] of cluster.entries()) {
    const { p, q } = seats[j + 2]
    if (!p) continue
    const amount = ease(p),
      phase = t * (1.06 + 0.13 * j) + j * 4
    const light =
      ease(p / 0.78) *
      (1 - ease(q)) *
      (0.79 + 0.16 * sin(phase) + 0.05 * cos(phase * 2))
    pin(
      x + 12 * sin(t * 0.079),
      y + 5 * cos(t * 0.112),
      k * (0.62 + 0.38 * amount + 0.19 * pulse((p - 0.74) / 0.14)),
      tint,
      light,
    )
  }
  const { p, q } = seats[1]
  starlight(t, p, q > 0, q > 0 ? { p, q } : null)
}
