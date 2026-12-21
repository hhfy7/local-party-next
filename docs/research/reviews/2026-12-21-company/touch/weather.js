const { min, max } = Math

// The study has its own controls and framing. Use the actual client's
// painting and gesture code so a gesture can be compared in both places.
function makeScene(ctx, image, id, count) {
  const layer = document.createElement('canvas')
  const w = (layer.width = image.naturalWidth)
  const h = (layer.height = image.naturalHeight)
  const sky = interactiveLandscape(layer, id, null)
  const ink = layer.getContext('2d')
  const company = companyPaint(ink, id, sky)
  const seats = companyMotion(id, count - 1)
  function paint(dt, view, held) {
    seats.advance(dt)
    sky.paint(dt, held, seats.seats[1].progress)
    ink.save()
    company(sky.state.sky.time, seats.seats)
    ink.restore()
    ctx.save()
    ctx.setTransform(view.s, 0, 0, view.s, -view.x * view.s, -view.y * view.s)
    ctx.drawImage(image, 0, 0)
    ctx.drawImage(layer, 0, 0)
    ctx.restore()
  }
  return { paint, stroke: sky.steer, contact: sky.state.contact, seats, w, h }
}
