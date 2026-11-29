import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../useAppStore'
import { getNickname, getRoomSession } from '@/utils/storage'

const { listeners, socket } = vi.hoisted(() => {
  const listeners = new Map<string, (...args: unknown[]) => void>()
  const socket = {
    id: 'local-socket',
    connected: true,
    active: true,
    emit: vi.fn(),
    connect: vi.fn(),
    on: (name: string, handler: (...args: unknown[]) => void) =>
      listeners.set(name, handler),
  }
  return { listeners, socket }
})
vi.mock('socket.io-client', () => ({ io: () => socket }))
const user = {
  id: socket.id,
  username: '房主',
  clientId: 'client',
  roomId: 'room',
}
function joinRoom() {
  listeners.get('room_joined')?.({
    roomId: 'room',
    roomName: '夜场放映',
    hostId: user.id,
    users: [user],
    history: [],
    resumeToken: 'private-token',
  })
}
describe('房间 Socket 状态', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    useAppStore.setState(useAppStore.getInitialState(), true)
    useAppStore.getState().connect()
  })
  it('保存本人的恢复凭据与房间成员', () => {
    joinRoom()
    expect(useAppStore.getState().currentUser).toEqual(user)
    expect(useAppStore.getState().roomName).toBe('夜场放映')
    expect(getRoomSession('room')).toBe('private-token')
    expect(getRoomSession('another-room')).toBeUndefined()
    const peer = { ...user, id: 'peer' }
    listeners.get('user_joined')?.(peer)
    listeners.get('user_updated')?.({ ...peer, fileName: 'video.mp4' })
    expect(useAppStore.getState().users[1].fileName).toBe('video.mp4')
    listeners.get('host_updated')?.(peer.id)
    expect(useAppStore.getState().hostId).toBe(peer.id)
    listeners.get('user_left')?.(peer.id)
    expect(useAppStore.getState().users).toEqual([user])
  })
  it('收到本人的昵称变更时同时更新成员、身份卡和重连使用的昵称', () => {
    joinRoom()
    const renamed = { ...user, username: '新昵称' }
    listeners.get('user_updated')?.(renamed)
    expect(useAppStore.getState().currentUser).toEqual(renamed)
    expect(useAppStore.getState().users).toEqual([renamed])
    expect(getNickname()).toBe(renamed.username)
  })
  it('区分播放中和暂停时的跳转，成员无文件时也记录心跳', () => {
    listeners.get('receive_sync')?.({
      type: 'seek',
      paused: false,
      timestamp: 28,
    })
    expect(useAppStore.getState().lastAction).toEqual({
      type: 'play',
      timestamp: 28,
    })
    listeners.get('receive_heartbeat')?.({ paused: false, timestamp: 39 })
    expect(useAppStore.getState().lastAction).toEqual({
      type: 'play',
      timestamp: 39,
    })
    listeners.get('receive_sync')?.({
      type: 'seek',
      paused: true,
      timestamp: 10,
    })
    expect(useAppStore.getState().lastAction).toEqual({
      type: 'pause',
      timestamp: 10,
    })
  })
  it('普通断线保留当前房间，主动离房后清空状态', () => {
    joinRoom()
    listeners.get('disconnect')?.()
    expect(useAppStore.getState().connected).toBe(false)
    expect(useAppStore.getState().connectionError).toBe(true)
    expect(useAppStore.getState().currentUser).toEqual(user)
    listeners.get('connect')?.()
    expect(useAppStore.getState().connectionError).toBe(false)
    useAppStore.getState().leaveRoom()
    expect(socket.emit).toHaveBeenCalledWith('leave_room')
    expect(useAppStore.getState().currentUser).toBeNull()
  })
})
