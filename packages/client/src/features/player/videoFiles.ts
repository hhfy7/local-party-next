const VIDEO_TYPES = {
  'video/mp4': ['.mp4', '.m4v'],
  'video/x-matroska': ['.mkv'],
  'video/webm': ['.webm'],
  'video/quicktime': ['.mov', '.qt'],
  'video/x-msvideo': ['.avi'],
  'video/x-ms-wmv': ['.wmv'],
  'video/x-flv': ['.flv'],
  'video/mpeg': ['.mpg', '.mpeg'],
  'video/mp2t': ['.ts', '.mts', '.m2ts'],
  'video/ogg': ['.ogv'],
  'video/3gpp': ['.3gp', '.3gpp'],
  'video/3gpp2': ['.3g2', '.3gpp2'],
}
const VIDEO_EXTENSIONS = Object.values(VIDEO_TYPES).flat()

export function isVideoFile(file: File) {
  const name = file.name.toLowerCase()
  return (
    file.type.startsWith('video/') ||
    VIDEO_EXTENSIONS.some(ext => name.endsWith(ext))
  )
}

export function videoPickerAccept() {
  // Android Chrome drops the whole filter if any MIME type (including
  // wildcards or types inferred from extensions) is unknown to Android.
  const { userAgentData } = navigator as Navigator & {
    userAgentData?: { platform: string }
  }
  if (
    userAgentData?.platform === 'Android' ||
    /Android/i.test(navigator.userAgent)
  )
    return Object.fromEntries(Object.keys(VIDEO_TYPES).map(type => [type, []]))
  return { 'video/*': VIDEO_EXTENSIONS }
}
