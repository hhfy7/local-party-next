import { Worker } from 'node:worker_threads'
import { once } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import { createPartyServer } from '../../app'
import { leaveRoom } from '../../state/roomMembership'
import { roomStore } from '../../state/roomStore'
import {
  buildMockRoom,
  buildMockUser,
  createMockServer,
  createMockSocket,
} from '../utils/testUtils'

function createRoom() {
  const host = buildMockUser({ id: 'host' })
  return roomStore.createRoom(
    buildMockRoom({
      users: [host],
      hostId: host.id,
      hostMemberId: host.clientId,
    }),
  )
}

afterEach(() => {
  roomStore.setDraining(false)
  for (const id of Object.keys(roomStore.getAllRooms()))
    roomStore.deleteRoom(id)
})

it('单人房间断线后，60 秒保护期内仍计入活动房间，期满仅保留空房', () => {
  vi.useFakeTimers()
  const room = createRoom()
  leaveRoom(
    createMockServer() as unknown as Parameters<typeof leaveRoom>[0],
    createMockSocket({ id: room.hostId }) as unknown as Parameters<
      typeof leaveRoom
    >[1],
  )
  expect(room.users).toHaveLength(0)
  vi.advanceTimersByTime(59_999)
  expect(roomStore.activeRoomCount()).toBe(1)
  vi.advanceTimersByTime(1)
  expect(roomStore.activeRoomCount()).toBe(0)
  expect(roomStore.getRoom(room.id)?.users).toEqual([])
})

it('维护排空时保留已有房间，健康检查和恢复接口反映实际活动数', async () => {
  vi.useRealTimers()
  const { httpServer, close } = await createPartyServer(
    undefined,
    ':memory:',
    '',
  )
  try {
    httpServer.listen(0, '127.0.0.1')
    await once(httpServer, 'listening')
    const address = httpServer.address()
    if (!address || typeof address === 'string')
      throw new Error('服务未监听 TCP')
    const base = 'http://127.0.0.1:' + address.port
    async function request(path: string, method = 'GET') {
      const response = await fetch(base + path, { method })
      expect(response.status).toBe(200)
      return response.json()
    }
    const health = {
      ready: true,
      draining: false,
      activeRooms: 0,
      storageWritable: true,
      storageWorkerAlive: true,
      canCreateRoom: true,
      pendingWrites: 0,
      dropped: 0,
    }
    expect(await request('/health')).toEqual(health)
    const room = createRoom()
    expect(await request('/maintenance/drain', 'POST')).toEqual({
      activeRooms: 1,
    })
    expect(await request('/health')).toEqual({
      ...health,
      canCreateRoom: false,
      draining: true,
      activeRooms: 1,
    })
    roomStore.deleteRoom(room.id)
    expect(await request('/maintenance/resume', 'POST')).toEqual({
      activeRooms: 0,
    })
    expect(await request('/health')).toEqual(health)
  } finally {
    await close()
  }
})

it('记录线程退出只告警一次，保留存活状态并明确禁止新建，不能误报恢复', async () => {
  vi.useRealTimers()
  const post = vi.spyOn(Worker.prototype, 'postMessage')
  const { httpServer, close, journal } = await createPartyServer(
    undefined,
    ':memory:',
    '',
  )
  try {
    httpServer.listen(0, '127.0.0.1')
    await once(httpServer, 'listening')
    const address = httpServer.address()
    if (!address || typeof address === 'string') throw Error('未开始监听')
    const worker = post.mock.contexts[0] as Worker
    await worker.terminate()
    await journal.retry()
    const health = await fetch('http://127.0.0.1:' + address.port + '/health')
    expect(await health.json()).toMatchObject({
      ready: true,
      draining: false,
      storageWorkerAlive: false,
      storageWritable: false,
      canCreateRoom: false,
    })
    expect(
      vi.mocked(console.error).mock.calls.map(([line]) => JSON.parse(line)),
    ).toMatchObject([{ event: 'storage.worker_exited', pendingWrites: 0 }])
    expect(console.info).not.toHaveBeenCalled()
  } finally {
    post.mockRestore()
    await close()
  }
})
