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
