export const title = '来一起看电影吧'
export const description = '打开 Local Party，和朋友同步播放，边看边聊。'
export const cover = import.meta.env.BASE_URL + 'invite.jpg'

// Copy a standalone linked image and text, never the dialog or its controls.
export function invitationMarkup(url: string) {
  const link = document.createElement('a')
  link.href = url
  link.style.cssText =
    'display:block;max-width:320px;color:#152b45;text-decoration:none'
  const image = document.createElement('img')
  image.src = new URL(cover, location.origin).href
  image.alt = '晴海与灯塔'
  image.width = 320
  image.style.cssText =
    'display:block;width:100%;max-width:320px;border-radius:12px;margin-bottom:8px'
  const heading = document.createElement('strong')
  heading.textContent = title
  link.append(image, heading, document.createElement('br'), description)
  return link.outerHTML
}
