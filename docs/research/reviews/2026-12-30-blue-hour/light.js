// The daytime illustration is the fixed coordinate system. Cache two lighting
// passes on decode. Only layer opacity changes during a gesture.
export const clamp = x => Math.min(1, Math.max(0, x))
export function ramp(a, b, x) {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const mix = (a, b, t) => a + (b - a) * t
const bell = x => Math.exp(-x * x)
const random = i => (((Math.sin(i * 53.897 + 1.4) * 44190.96) % 1) + 1) % 1
function noise(x, y) {
  const u = Math.floor(x),
    v = Math.floor(y),
    t = ramp(0, 1, x - u),
    f = u + v * 1991
  return (
    mix(
      mix(random(f), random(f + 1), t),
      mix(random(f + 1991), random(f + 1992), t),
      ramp(0, 1, y - v),
    ) - 0.5
  )
}
const W = 1200,
  H = 800,
  mx = 437,
  my = 153,
  radius = 24
export function illuminate(img, dusk, night, sea) {
  const a = dusk.getContext('2d', { willReadFrequently: true })
  const b = night.getContext('2d')
  const c = sea.getContext('2d')
  a.drawImage(img, 0, 0, W, H)
  const src = a.getImageData(0, 0, W, H).data
  const sun = a.createImageData(W, H),
    sky = b.createImageData(W, H),
    ripples = c.createImageData(W, H)
  const d = sun.data,
    n = sky.data,
    r = ripples.data
  const clear = new Uint8Array(W * H)
  let seed = 821
  for (let y = 0; y < H; y++) {
    const h = y / 510,
      t = Math.min(h, 1)
    const duskBand = bell((y - 475) / 130)
    const seaDepth = clamp((y - 510) / 240)
    for (let x = 0; x < W; x++) {
      const j = (x + y * W) * 4
      // Same sky sample as the app's animated meteor cover.
      const underTrail =
        y < 268 && x > 210 && x < 710 && Math.abs(y - (x - 248) * 0.596) < 6
      const underHead = (x - 684) ** 2 + (y - 260) ** 2 < 38 ** 2
      const i = underHead ? j - 420 : underTrail ? j - 240 : j
      const R = src[i],
        G = src[i + 1],
        B = src[i + 2]
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const grain = (seed / 4294967296 - 0.5) * 4
      const v = (0.25 * R + 0.56 * G + 0.19 * B) / 255
      const silver = bell((x - mx) / 264)
      const afterglow = bell((x - 323) / 385)
      let dr, dg, db, nr, ng, nb
      const coast =
        x > 620 &&
        y >= 400 &&
        (R > B + 22 ||
          B < 143 ||
          (x > 770 && y >= 436) ||
          (x > 710 && y >= 462))
      const headland = x < 396 && y > 454 && y < 511 && (B < 215 || G < 194)
      const tower =
        y >= 283 &&
        y < 422 &&
        ((x >= 799 && x <= 839 && y < 331 && (R > B + 10 || G < 111)) ||
          (y >= 328 && Math.abs(x - 818.5) < 10.5 + (y - 328) * 0.055) ||
          (y >= 378 &&
            x > 768 &&
            x < 814 &&
            (R > B + 13 || (x > 776 && y >= 396))))
      if (tower) {
        const red = R - B > 42 && G < 172
        const shade = x > 819 ? 0.64 : 1
        const lit = ramp(0.14, 0.95, v) * shade
        dr = red ? 167 : 38 + 201 * lit
        dg = red ? 66 : 48 + 158 * lit
        db = red ? 53 : 83 + 97 * lit
        nr = red ? 121 : 12 + 131 * lit
        ng = red ? 53 : 24 + 140 * lit
        nb = red ? 48 : 50 + 140 * lit
        if (y > 303 && y < 319 && x > 811 && x < 825) {
          dr = nr = 255
          dg = 224
          ng = 230
          db = 148
          nb = 166
        }
      } else if (
        y >= 510 &&
        !coast &&
        x < 663 &&
        B > G + 23 &&
        B > 108 &&
        G > 67
      ) {
        const wave = clamp((R - 44) / 185)
        const light = afterglow * (1 - seaDepth * 0.91)
        dr = 28 + light * (74 + wave * 96) + wave * 73
        dg = 53 + v * 44 + light * (24 + wave * 44) + wave * 48
        db = 97 + v * 96 + wave * 30 - 21 * light
        nr = 5 + v * 22 + wave * 67
        ng = 15 + v * 44 + wave * 64
        nb = 39 + v * 80 + wave * 71
        // Glints follow the existing painted wave crests. The reflected
        // path spreads with distance from the horizon, never onto the hill.
        if (x > 192 && x < 653 && y < 695) {
          const dy = y - 510
          const width = 29 + dy * 0.34
          const tail = bell((x - mx + noise(x / 54, y * 0.6) * 38) / width)
          const crest = ramp(5, 148, R + noise(x / 18, y * 0.7) * 62 - 10)
          const weight = tail * (1 - ramp(55, 176, dy))
          const shine = weight * (0.085 + crest * 1.32)
          nr += weight * 13
          ng += weight * 18
          nb += weight * 20
          r[j] = 255
          r[j + 1] = 238
          r[j + 2] = 196
          r[j + 3] = 255 * shine
        }
      } else if (headland) {
        dr = 35 + v * 76
        dg = 44 + v * 74
        db = 72 + v * 80
        nr = 10 + v * 30
        ng = 20 + v * 41
        nb = 44 + v * 58
      } else if (coast || y >= 510) {
        const f = clamp((v - 0.14) * 1.24)
        const bright = ramp(0.49, 0.85, v)
        const edge = bright * (0.75 + 0.25 * silver)
        dr = 10 + f * 43 + edge * 119
        dg = 29 + f * 67 + edge * 43
        db = 58 + f * 56 - edge * 32
        nr = 5 + f * 7 + edge * 36
        ng = 15 + f * 44 + edge * 28
        nb = 35 + f * 47 + edge * 22
      } else {
        // Separate high cumulus from blue air using the original red channel
        // relative to the clear sky at the same elevation.
        const base =
          y < 341 ? 23 + 13 * t : 33 + 167 * ((y - 341) / 169) ** 1.38
        const cloud = ramp(0, 130, R - base)
        const lit = ramp(136, 255, R)
        const rim = ramp(226, 255, G) * ramp(180, 255, R)
        const pink = (0.34 + 0.66 * afterglow) * (0.35 + 0.65 * t)
        const glow = duskBand * (0.42 + afterglow * 0.58)
        const mist = bell((y - 507) / 99)
        const lunar = bell((x - mx) / 185) * bell((y - my) / 153)
        const grainCloud =
          cloud *
          (noise(x / 38, y / 29) * 7 +
            noise(x / 13, y / 9) * 3 +
            noise(x / 4, y / 3) * 1.6)
        dr =
          mix(
            51 + 77 * t + 147 * glow,
            94 + 58 * lit + 67 * rim + 56 * pink,
            cloud,
          ) + grainCloud
        dg =
          mix(
            74 + 66 * t + 47 * glow,
            104 + 34 * lit + 46 * rim + 14 * pink,
            cloud,
          ) + grainCloud
        db =
          mix(
            138 + 50 * t - 54 * glow,
            148 + 26 * lit + 10 * rim - 36 * pink,
            cloud,
          ) + grainCloud
        nr =
          mix(
            6 + 17 * t + 31 * mist + 19 * lunar,
            22 + 19 * lit + 19 * rim + silver * 16,
            cloud,
          ) + grainCloud
        ng =
          mix(
            18 + 39 * t + 26 * mist + 24 * lunar,
            42 + 21 * lit + 17 * rim + silver * 15,
            cloud,
          ) + grainCloud
        nb =
          mix(
            48 + 53 * t + 21 * mist + 26 * lunar,
            81 + 26 * lit + 19 * rim + silver * 18,
            cloud,
          ) + grainCloud
        if (cloud < 0.025 && y < 410) clear[j / 4] = 1
      }
      d[j] = dr + grain
      d[j + 1] = dg + grain
      d[j + 2] = db + grain
      d[j + 3] = 255
      n[j] = nr + grain
      n[j + 1] = ng + grain
      n[j + 2] = nb + grain
      n[j + 3] = 255
    }
  }
  a.putImageData(sun, 0, 0)
  b.putImageData(sky, 0, 0)
  c.putImageData(ripples, 0, 0)
  // A lightly textured lunar disc with a soft penumbra.
  for (let i = 0; i < 255; i++) {
    const x = Math.floor(random(i) * W),
      y = Math.floor(random(373 + i) * 400)
    if (!clear[x + y * W] || Math.hypot(x - mx, y - my) < 67) continue
    b.fillStyle = 'rgba(222,235,255,' + (0.32 + 0.6 * random(i + 693)) + ')'
    b.beginPath()
    b.arc(x, y, 0.4 + random(i + 935) ** 3 * 1.05, 0, Math.PI * 2)
    b.fill()
  }
  const glow = b.createRadialGradient(mx, my, radius - 1, mx, my, 104)
  glow.addColorStop(0, '#fff1cf65')
  glow.addColorStop(0.18, '#fff0d026')
  glow.addColorStop(1, '#ffedc400')
  b.fillStyle = glow
  b.fillRect(mx - 105, my - 105, 210, 210)
  b.save()
  b.beginPath()
  b.arc(mx, my, radius, 0, Math.PI * 2)
  b.clip()
  b.fillStyle = '#fff5d9'
  b.fillRect(mx - 26, my - 26, 52, 52)
  for (let j = 0; j < 52; j++)
    for (let i = 0; i < 52; i++) {
      const dust =
        noise(i / 9, j / 8) +
        0.54 * noise(i / 4, j / 4) +
        0.26 * noise(i / 1.5, j / 1.5)
      b.fillStyle = 'rgba(150,126,109,' + clamp((0.25 + dust) * 0.34) + ')'
      b.fillRect(mx - 26 + i, my - 26 + j, 1, 1)
    }
  b.restore()
}
