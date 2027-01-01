import { STUN_SERVERS } from '@local-party/shared/stun'

export const RTC_CONFIG: RTCConfiguration = {
  iceServers: STUN_SERVERS.map(urls => ({ urls })),
}
