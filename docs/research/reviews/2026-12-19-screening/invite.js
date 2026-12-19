// 两个原型页面共用的示例邀请。绝不把原页面的参数、免密凭据或本地路径放进剪贴板。
window.invitationKit = (() => {
  const hosted = ['http:', 'https:'].includes(location.protocol)
  function link() {
    const base = hosted ? location.href : 'https://local-party.example/'
    const url = new URL('preview.html?invite=PA2V7', base)
    url.username = url.password = ''
    return url.href
  }

  function cardMarkup(url) {
    const template = document.createElement('template')
    template.innerHTML = `<a style="display:block;max-width:320px;color:#152b45;text-decoration:none">
      <img alt="晴海与灯塔" width="320" style="display:block;width:100%;max-width:320px;border-radius:12px;margin-bottom:8px">
      <strong>来一起看电影吧</strong><br>
      <span>打开 Local Party，和朋友同步播放，边看边聊。</span>
    </a>`
    template.content.querySelector('a').href = url
    template.content.querySelector('img').src = new URL('cover.jpg', url).href
    return template.innerHTML
  }

  async function copy(mode, container) {
    const url = link()
    const rich = mode === 'card'
    const markup = rich ? cardMarkup(url) : ''
    const warning = hosted ? '' : '仅示例地址，部署后才能试发。'
    const feedback = document.createElement('span')
    feedback.textContent = '正在复制…'
    container.replaceChildren(feedback)
    try {
      if (rich) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([markup], { type: 'text/html' }),
            'text/plain': new Blob([url], { type: 'text/plain' }),
          }),
        ])
      } else {
        await navigator.clipboard.writeText(url)
      }
      feedback.textContent =
        (rich ? '已复制图文邀请，接收端也可只取网址。' : '已复制邀请链接。') +
        warning
      return true
    } catch {
      if (!container.contains(feedback)) return false
      // 局域网 HTTP 和拒绝权限时，允许用户通过系统菜单或键盘完成复制。
      feedback.textContent =
        '无法自动复制，请长按或选中下面的网址复制。' + warning
      const field = document.createElement('input')
      field.type = 'text'
      field.readOnly = true
      field.value = url
      field.setAttribute(
        'aria-label',
        rich ? '手动复制图文邀请' : '手动复制邀请链接',
      )
      field.style.cssText =
        'display:block;width:100%;min-width:0;min-height:44px;font-size:16px;margin-top:6px'
      field.onfocus = () => field.select()
      if (rich) {
        field.oncopy = event => {
          if (
            !event.clipboardData ||
            field.selectionStart !== 0 ||
            field.selectionEnd !== url.length
          )
            return
          event.clipboardData.setData('text/plain', url)
          event.clipboardData.setData('text/html', markup)
          event.preventDefault()
        }
      }
      container.append(field)
      field.focus({ preventScroll: true })
      field.select()
      return false
    }
  }
  return { link, copy }
})()
