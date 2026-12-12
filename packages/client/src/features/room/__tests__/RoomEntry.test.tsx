import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LandingPage } from '@/pages/LandingPage'
import { useAppStore } from '@/stores/useAppStore'
import {
  getLastRoom,
  saveLastRoom,
  saveNickname,
  saveRoomSession,
  getRoomSession,
} from '@/utils/storage'
import { RoomEntry } from '../RoomEntry'
import { useRoomLogic } from '../useRoomLogic'
import { parseRoomLink } from '../roomLink'

const requestRoom = vi.fn()
const connect = vi.fn()
const cancelRoomRequest = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  useAppStore.setState({
    requestRoom,
    connect,
    cancelRoomRequest,
    connected: true,
  })
})
afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  localStorage.clear()
  sessionStorage.clear()
})

function CurrentPath() {
  return <p>{useLocation().pathname}</p>
}
function home() {
  return render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/room/:roomId" element={<CurrentPath />} />
      </Routes>
    </MemoryRouter>,
  )
}
function Invitation() {
  const { handleJoin, inviteStatus, joining, joinError } = useRoomLogic('ROOM1')
  return (
    <RoomEntry
      invitation={{
        roomId: 'ROOM1',
        onJoin: handleJoin,
        inviteStatus,
        pending: joining,
        error: joinError,
      }}
    />
  )
}
function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}
function click(name: string | RegExp) {
  fireEvent.click(screen.getByRole('button', { name }))
}

it('首页读取昵称和最近访问，移除入口不撤销具体场次的恢复凭据', () => {
  saveNickname('放映员')
  saveLastRoom('ROOM1')
  const previous = { instanceId: 'instance', resumeToken: 'private' }
  saveRoomSession('ROOM1', previous)
  const view = home()
  expect(screen.getByLabelText('你的昵称')).toHaveValue('放映员')
  click('移除上次房间记录')
  expect(getLastRoom()).toBeNull()
  expect(screen.queryByRole('button', { name: /回到房间/ })).toBeNull()
  expect(getRoomSession('ROOM1')).toEqual(previous)
  view.unmount()
  expect(cancelRoomRequest).toHaveBeenCalledOnce()
})

it('首页点击回到房间只切换路由，交给房间会话处理恢复', async () => {
  saveLastRoom('ROOM1')
  home()
  click(/回到房间/)
  expect(await screen.findByText('/room/ROOM1')).toBeVisible()
  expect(requestRoom).not.toHaveBeenCalled()
})

it('创建时校验昵称、密码、中文组合输入，成功后使用服务端返回的房号', async () => {
  home()
  change('你的昵称', '   ')
  expect(screen.getByRole('button', { name: '创建并进入' })).toBeDisabled()
  change('你的昵称', ' 放映员 ')
  const name = screen.getByLabelText('你的昵称')
  expect(fireEvent.keyDown(name, { key: 'Enter', isComposing: true })).toBe(
    false,
  )
  click(/房间名和密码/)
  change('房间名称', '私人影院')
  change('房间密码', '12a')
  click('创建并进入')
  expect(screen.getByRole('alert')).toHaveTextContent('4 位数字')
  expect(requestRoom).not.toHaveBeenCalled()
  change('房间密码', 'a12-345')
  click('显示密码')
  expect(screen.getByLabelText('房间密码')).toHaveAttribute('type', 'text')
  expect(screen.getByLabelText('房间密码')).toHaveValue('1234')
  requestRoom.mockResolvedValueOnce({ success: true, roomId: 'ROOM1' })
  click('创建并进入')
  expect(await screen.findByText('/room/ROOM1')).toBeVisible()
  expect(requestRoom).toHaveBeenCalledWith({
    kind: 'create',
    input: { username: '放映员', roomName: '私人影院', password: '1234' },
  })
})

it('只接受本站同部署路径链接，fragment 邀请令牌保持编码且失效可改输密码', async () => {
  home()
  change('你的昵称', '访客')
  click('加入房间')
  change('房间号或邀请链接', 'https://example.org/room/abc12#token=fake')
  click('进入房间')
  expect(screen.getByRole('alert')).toHaveTextContent('本站')
  expect(requestRoom).not.toHaveBeenCalled()
  const link = new URL(
    import.meta.env.BASE_URL + 'room/abc12#token=a%2Bb%3D',
    location.href,
  )
  change('房间号或邀请链接', link.href)
  requestRoom.mockResolvedValueOnce({
    success: false,
    code: 'invalid_invite',
    error: '免密邀请已失效',
  })
  click('进入房间')
  expect(await screen.findByRole('alert')).toHaveTextContent('已失效')
  expect(requestRoom).toHaveBeenCalledWith({
    kind: 'join',
    input: {
      roomId: 'ABC12',
      username: '访客',
      token: 'a+b=',
      password: undefined,
    },
  })
  change('房间密码', '1234')
  requestRoom.mockResolvedValueOnce({ success: true, roomId: 'ABC12' })
  click('进入房间')
  expect(await screen.findByText('/room/ABC12')).toBeVisible()
  expect(requestRoom).toHaveBeenLastCalledWith({
    kind: 'join',
    input: {
      roomId: 'ABC12',
      username: '访客',
      password: '1234',
      token: undefined,
    },
  })
})

it('邀请页令牌失效后输错密码仍保持密码入口，重试不会再发旧令牌', async () => {
  render(
    <MemoryRouter initialEntries={['/room/ROOM1#token=expired']}>
      <Invitation />
    </MemoryRouter>,
  )
  change('你的昵称', '来宾')
  requestRoom.mockResolvedValueOnce({
    success: false,
    code: 'invalid_invite',
    error: '免密邀请已失效',
  })
  click('进入房间')
  expect(await screen.findByRole('alert')).toHaveTextContent('已失效')
  expect(requestRoom).toHaveBeenCalledWith({
    kind: 'join',
    input: {
      username: '来宾',
      roomId: 'ROOM1',
      token: 'expired',
      password: undefined,
    },
  })
  change('房间密码', '8888')
  requestRoom.mockResolvedValueOnce({
    success: false,
    code: 'wrong_password',
    error: '密码错误',
  })
  await act(async () => click('进入房间'))
  expect(screen.getByRole('alert')).toHaveTextContent('密码错误')
  expect(screen.getByLabelText('房间密码')).toHaveValue('8888')
  expect(requestRoom).toHaveBeenLastCalledWith({
    kind: 'join',
    input: {
      username: '来宾',
      roomId: 'ROOM1',
      token: undefined,
      password: '8888',
    },
  })
})

it('只认五位房号或同源邀请，不从 URL 查询参数读取凭据', () => {
  expect(parseRoomLink(' aa123 ')).toEqual({ roomId: 'AA123' })
  expect(parseRoomLink('xx')).toBeNull()
  const code = new URL(
    import.meta.env.BASE_URL + 'room/abc12?token=sensitive',
    location.href,
  )
  expect(parseRoomLink(code.href)).toEqual({
    roomId: 'ABC12',
    token: undefined,
  })
  code.username = 'other'
  expect(parseRoomLink(code.href)).toBeNull()
})

it('外观与候场背景分别保存，切换时表单保留输入', () => {
  home()
  change('你的昵称', '本地')
  click('外观')
  fireEvent.click(screen.getByText('夜场'))
  fireEvent.click(screen.getByLabelText('选择海岸候场画面'))
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(localStorage.getItem('lp_theme')).toBe('dark')
  expect(sessionStorage.getItem('lp_lobby_scene')).toBe('coast')
  expect(screen.getByLabelText('你的昵称')).toHaveValue('本地')
})
