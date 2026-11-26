// 房间ID -> {定时器, 原房主的客户端 ID}
export const hostTransferTimers = new Map<
  string,
  {
    timer: NodeJS.Timeout
    expectedHostClientId: string
  }
>()

// 一个两人房间同时只能传一个文件。
export const activeTransfers = new Map<
  string,
  {
    id: string
    senderId: string
    receiverId: string
    accepted: boolean
  }
>()
