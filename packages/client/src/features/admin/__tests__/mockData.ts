import type { LiveMember, LiveRoom } from '@local-party/shared/admin'

export const host: LiveMember = {
  name: '房主甲',
  alias: 'A',
  confirmed: true,
  host: true,
  ready: true,
  mode: 'host',
  playing: true,
  stale: false,
}
export const guest: LiveMember = {
  ...host,
  name: '乙',
  alias: 'B',
  host: false,
  mode: 'following',
  playing: false,
}
export const room: LiveRoom = {
  sessionId: 'a'.repeat(20),
  roomLogRef: null,
  code: 'ABCDE',
  name: '放映室',
  started: 1000,
  lastActive: 1000,
  ended: null,
  reason: null,
  peak: 1,
  together: null,
  gap: 0,
  stage: 'playing',
  playback: { source: 'file', position: 15, rate: 1, estimated: false },
  online: 1,
  members: [host],
  impact: '[["A"],[]]',
  tasks: [],
  events: [],
  attention: false,
  missing: false,
}

export const platform = {
  since: 1000,
  requests: [],
  affectedMembers: 0,
  recoveries: 0,
  automaticRecoveries: 0,
  repeatedMembers: 0,
}
export const board = { rooms: [room], platform, writable: true, at: 1000 }

export const transfer: LiveRoom['tasks'][number] = {
  taskId: 'c'.repeat(20),
  transferLogRef: 'd'.repeat(20),
  sender: 'A',
  receiver: 'B',
  senderName: '同名',
  receiverName: '同名',
  started: 1000,
  updated: 2000,
  feedback: 3000,
  step: 'transferring',
  status: 'transferring',
  failure: null,
  side: null,
  percent: 25,
  speed: 1024,
  stalled: false,
}
