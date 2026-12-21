function mark(layer: HTMLElement, name: string) {
  const node = document.createElement('span')
  node.className = name
  layer.append(node)
  return node
}

export function burst(layer: HTMLElement, x: number, y: number) {
  if (!layer.animate) return
  if (layer.childElementCount >= 4) layer.firstElementChild?.remove()
  const group = mark(layer, 'sky-burst')
  group.style.left = x * 100 + '%'
  group.style.top = y * 100 + '%'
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
