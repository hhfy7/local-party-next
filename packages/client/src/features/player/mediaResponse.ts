// Responses need not advertise their size. Check the stream before retaining it.
export async function boundedBytes(response: Response, limit: number) {
  if (!response.body || Number(response.headers.get('content-length')) > limit)
    return
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > limit) {
      void reader.cancel().catch(() => {})
      return
    }
    chunks.push(value)
  }
  if (!size) return
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}
