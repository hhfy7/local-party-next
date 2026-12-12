// Opt-in for isolated localhost tests on hosts whose default interface cannot
// route local UDP. Chromium can enumerate the other ICE paths without opening
// a physical microphone or camera. Signalling and DataChannel remain real.
export const rtcBrowserArgs =
  process.env.P2P_ALL_INTERFACES === '1'
    ? ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    : []
