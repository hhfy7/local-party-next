import { STUN_SERVERS } from '@local-party/shared'

export const RTC_CONFIG: RTCConfiguration = {
  iceServers: STUN_SERVERS.map(urls => ({ urls })),
}
