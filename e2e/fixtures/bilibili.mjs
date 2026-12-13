// Preloaded only in Playwright's Node server. The browser still fetches and
// decodes the MP4 itself, using the test's own route for the simulated CDN.
const originalFetch = globalThis.fetch
let serial = 0
globalThis.fetch = async (input, init) => {
  const url = new URL(input)
  if (url.hostname === '127.0.0.1' || url.hostname === 'localhost')
    return originalFetch(input, init)
  if (url.hostname !== 'api.bilibili.com')
    throw new Error('Unexpected external request in the offline test server')
  const bv = url.searchParams.get('bvid')
  if (url.pathname === '/x/web-interface/view' && bv === 'BV1LPcourse1')
    return Response.json({
      code: 0,
      data: {
        bvid: bv,
        aid: 400,
        title: '编程入门课程',
        pages: Array.from({ length: 164 }, (_, i) => ({
          page: i + 1,
          cid: 400 + i + 1,
          duration: 30,
          part: i === 106 ? '如何理解变量和函数' : '编程练习 ' + (i + 1),
        })),
      },
    })
  if (
    url.pathname === '/x/web-interface/view' &&
    bv?.startsWith('BV1LPdemo00')
  ) {
    const episodes = ['序章', '山间的来信', '归途'].map((title, i) => ({
      bvid: 'BV1LPdemo00' + (i + 1),
      title,
      cid: 201 + i,
      page: { page: 1, cid: 201 + i, part: title, duration: 30 },
    }))
    const selected = episodes.find(item => item.bvid === bv)
    const single = !selected
    const item = selected ?? episodes[0]
    return Response.json({
      code: 0,
      data: {
        bvid: bv,
        aid: item.cid,
        title: item.title,
        pages: [item.page],
        ...(!single && {
          ugc_season: {
            title: '山林三部曲',
            ep_count: 3,
            sections: [{ episodes }],
          },
        }),
      },
    })
  }
  if (url.pathname === '/x/web-interface/view')
    return Response.json({
      code: 0,
      data: {
        aid: 123,
        pic: 'http://i0.hdslb.com/bfs/archive/fixture.jpg',
        title: '放映室测试短片',
        pages: [
          { page: 1, cid: 101, part: '第一集', duration: 21 },
          { page: 2, cid: 102, part: '第二集', duration: 32 },
          { page: 3, cid: 103, part: '分离音轨', duration: 45 },
        ],
      },
    })
  if (url.pathname === '/x/player/playurl') {
    const cid = url.searchParams.get('cid')
    return Response.json({
      code: 0,
      data: {
        format: cid === '103' ? 'dash' : 'mp4',
        durl: [
          {
            url: 'https://test.bilivideo.com/' + cid + '/' + ++serial + '.mp4',
          },
        ],
      },
    })
  }
  return new Response(null, { status: 404 })
}
