// Only these two decorative layers have imperative children. Keeping them
// outside React state lets the sprite move without rerendering the form.
function mark(layer: HTMLElement, name: string) {
  const node = document.createElement('span')
  node.className = name
  layer.append(node)
  return node
}

export function burst(
  layer: HTMLElement,
  x: number,
  y: number,
  meteor: boolean,
) {
  if (!layer.animate) return
  if (layer.childElementCount >= 4) layer.firstElementChild?.remove()
  const group = mark(layer, 'sky-burst')
  group.style.left = x * 100 + '%'
  group.style.top = y * 100 + '%'
  if (meteor) {
    const line = mark(group, 'sky-trail')
    line.append(document.createElement('i'))
    line.animate(
      [
        { transform: 'translate(16%, -25%) scaleX(.35)', opacity: 0 },
        { transform: 'none', opacity: 1, offset: 0.22 },
        { transform: 'translate(-26%, 20%) scaleX(.08)', opacity: 0 },
      ],
      { duration: 1080, easing: 'ease-out' },
    )
  }
  const pulse = mark(group, 'sky-pulse')
  const flash = pulse.animate(
    [
      { opacity: 0, transform: 'scale(.12)' },
      { opacity: 1, transform: 'translateY(-.5cqh) scale(.5)', offset: 0.14 },
      { opacity: 0.58, transform: 'translateY(-3cqh) scale(1)', offset: 0.55 },
      { opacity: 0, transform: 'translateY(-8cqh) scale(1.32)' },
    ],
    { duration: 1320, easing: 'ease-out' },
  )
  flash.onfinish = flash.oncancel = () => group.remove()
}

// Sample the rendered path, including turns and interrupted transitions.
// No sampling during a hold, ambient drift or after the return flight.
export function starWake(layer: HTMLElement, flock: HTMLElement) {
  if (!layer.animate) return
  let frame = 0
  let until = 0
  let last = 0
  function draw(time: number) {
    frame = 0
    if (time > until) return
    frame = requestAnimationFrame(draw)
    if (time - last < 30) return
    last = time
    const box = layer.getBoundingClientRect()
    if (!box.width || !box.height) return
    const star = flock.getBoundingClientRect()
    const dot = mark(layer, 'sky-trace')
    dot.style.left = ((star.left - box.left) / box.width) * 100 + '%'
    dot.style.top = ((star.top - box.top) / box.height) * 100 + '%'
    const fade = dot.animate(
      [
        { opacity: 0.84, transform: 'scale(1)' },
        { opacity: 0, transform: 'scale(.2)' },
      ],
      690,
    )
    fade.onfinish = fade.oncancel = () => dot.remove()
  }
  return {
    follow(duration: number) {
      until = performance.now() + duration
      if (!frame) frame = requestAnimationFrame(draw)
    },
    stop() {
      cancelAnimationFrame(frame)
      layer.replaceChildren()
    },
  }
}
