// @vitest-environment node
import type { PlaybackSnapshot } from '@local-party/shared'
import { expect, it } from 'vitest'
import { FollowPolicy } from '../syncPolicy'

it.each(['native', 'youtube'] as const)(
  '%s 重连时只按新跳转更新暂停画面，换版本时清除暂停点',
  player => {
    const policy = new FollowPolicy(player)
    const expectHeldAt = (snapshot: PlaybackSnapshot, position: number) => {
      expect(policy.next(snapshot)).toBe('hold')
      expect(policy.pausedAt).toBe(position)
    }
    const heartbeat: PlaybackSnapshot = {
      revision: 1,
      sequence: 3,
      kind: 'heartbeat',
      state: 'playing',
      timestamp: 12,
      lastSeek: { sequence: 2, timestamp: 10 },
      rate: 1,
      sampledAt: 0,
    }
    expect(policy.next(heartbeat)).toBe('apply')
    policy.pause(13)
    policy.resetCursor()

    // 重连时仍携带暂停前的跳转，不能把画面拉回第 10 秒。
    expectHeldAt(heartbeat, 13)
    expectHeldAt({ ...heartbeat, kind: 'play', sequence: 4, timestamp: 14 }, 13)

    const afterSeek = {
      ...heartbeat,
      sequence: 6,
      timestamp: 32,
      lastSeek: { sequence: 5, timestamp: 30 },
    }
    expectHeldAt(afterSeek, 30)
    expectHeldAt({ ...afterSeek, kind: 'rate', rate: 2, sequence: 7 }, 30)

    const current = { ...afterSeek, revision: 2, lastSeek: null }
    expect(
      policy.next({
        ...current,
        kind: 'restore',
        state: 'paused',
        sequence: 0,
      }),
    ).toBe('apply')
    expect(policy.state).toBe('following')
    expect(policy.pausedAt).toBeNull()
    expect(policy.next({ ...afterSeek, sequence: 99 })).toBeNull()

    // 新版本的跳转序号比旧版本小，仍要生效。
    expect(policy.next({ ...current, kind: 'play', sequence: 1 })).toBe('apply')
    policy.pause(32)
    expectHeldAt({ ...heartbeat, revision: 2 }, 10)
    policy.catchUp()
    expect(policy.state).toBe('following')
    expect(policy.pausedAt).toBeNull()
  },
)
