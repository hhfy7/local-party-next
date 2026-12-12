export class RequestError extends Error {
  status: number
  constructor(status: number, retryAfter = 0) {
    super(
      status === 401
        ? '口令有误或登录已过期'
        : status === 429
          ? retryAfter > 1
            ? '此 IP 暂时无法登录，请在 ' +
              Math.ceil(retryAfter / 60) +
              ' 分钟后重试'
            : '登录请求过于频繁，请稍后重试'
          : status === 409
            ? '成员或任务已变化，请刷新后重新确认。'
            : status === 400
              ? '请检查查询条件或输入内容'
              : '管理服务暂时不可用',
    )
    this.status = status
  }
}
export async function request<T>(
  path: string,
  data?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch('/api/admin/' + path, {
    method: data ? 'POST' : 'GET',
    ...(data
      ? {
          headers: {
            'Content-Type': 'application/json',
            'X-Local-Party': 'admin',
          },
          body: JSON.stringify(data),
        }
      : {}),
    cache: 'no-store',
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(8000)])
      : AbortSignal.timeout(8000),
  })
  if (!response.ok)
    throw new RequestError(
      response.status,
      Number(response.headers.get('Retry-After')),
    )
  return response.json()
}
