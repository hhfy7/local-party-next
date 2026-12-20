import { INVITATION_CARD } from '@local-party/shared'

const { title, description, alt } = INVITATION_CARD
export const cover = import.meta.env.BASE_URL + INVITATION_CARD.image

// Copy a standalone linked image and text, never the dialog or its controls.
export function invitationMarkup(url: string) {
  const link = document.createElement('a')
  link.href = url
  link.style.cssText =
    'display:block;max-width:320px;border:1px solid #d8e2f5;border-radius:12px;background:#f5f8ff;color:#152b45;font:13px/1.5 sans-serif;text-decoration:none'
  const image = document.createElement('img')
  image.src = new URL(cover, location.origin).href
  image.alt = alt
  image.width = 320
  image.style.cssText =
    'display:block;width:100%;max-width:320px;border-radius:11px 11px 0 0'
  const heading = document.createElement('strong')
  heading.textContent = title
  heading.style.fontSize = '16px'
  const caption = document.createElement('span')
  caption.style.cssText = 'display:block;padding:10px 12px;text-wrap:balance'
  caption.append(heading, document.createElement('br'), description)
  link.append(image, caption)
  return link.outerHTML
}
