import {
  isActiveShare,
  type ChatMessage,
  type TransferResult,
} from '@local-party/shared'
import type { FileReceiver } from './FileReceiver'
import type { TransferView } from './TransferSession'

export function transferOutcome(
  view: TransferView,
  result: TransferResult,
  device: FileReceiver['deviceResult'],
  delivery: 'delivered' | 'declined' | 'none',
): Partial<TransferView> {
  if (device?.status === 'saved' && delivery !== 'delivered')
    return {
      phase: 'saved',
      reason:
        result.status === 'completed'
          ? '本机已保存，未替换当前影片。可自行打开已保存的文件。'
          : '本机已保存，房间未确认接收。可自行打开已保存的文件。',
    }
  if (delivery === 'declined')
    return {
      phase: 'discarded',
      reason: '未交付播放器，暂存已释放。可请房主重新分享。',
    }
  return {
    phase: result.status,
    bytes: result.status === 'completed' ? view.file.size : view.bytes,
    reason: result.status === 'failed' ? result.reason : undefined,
    details: result.status === 'failed' ? result.details : undefined,
    ...(device?.status === 'failed' && { fileError: device.reason }),
  }
}

// Room history cannot tell whether this browser retained a verified file.
export function keepTransferView(
  view: TransferView,
  card: ChatMessage | undefined,
) {
  return (
    !!card &&
    (isActiveShare(card) ||
      !!view.localDetails ||
      !!view.iceDetails ||
      !!view.fileError ||
      view.phase === 'saved' ||
      view.phase === 'discarded')
  )
}
