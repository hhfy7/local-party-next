// Optional Node preload for the local room probe. Only log CDN hosts, never signed URLs.
const original = globalThis.fetch
globalThis.fetch = async (input, ...opts) => {
  const res = await original(input, ...opts)
  if (String(input).includes('api.bilibili.com/x/player/playurl?')) {
    const d = await res
      .clone()
      .json()
      .catch(() => null)
    const item = d?.data?.durl?.[0]
    const host = url =>
      typeof url === 'string' ? URL.parse(url)?.hostname : undefined
    console.log(
      JSON.stringify({
        apiAt: new Date().toISOString(),
        result: d?.code,
        host: item?.url && host(item.url),
        alternates: Array.isArray(item?.backup_url)
          ? item.backup_url.map(host)
          : [],
      }),
    )
  }
  return res
}
