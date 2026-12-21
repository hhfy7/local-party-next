import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Each version test controls its own catalogue while the browser room stays open.
function catalogueState(title) {
  return /^LPVersion-[a-f0-9-]{36}$/.test(title)
    ? readFileSync(join(tmpdir(), title), 'utf8')
    : undefined
}

const digest = color =>
  createHash('sha1')
    .update(
      readFileSync(
        new URL('../test-assets/version-' + color + '.mp4', import.meta.url),
      ),
    )
    .digest('hex')
const red = digest('red')
const blue = digest('blue')

// Documents only. Unexpected external requests reach the offline server guard.
const previous = globalThis.fetch
globalThis.fetch = (input, init) => {
  const url = new URL(input)
  if (
    url.origin === 'https://archive.org' &&
    url.pathname.startsWith('/metadata/')
  ) {
    const identifier = url.pathname.slice(10)
    const state = catalogueState(identifier)
    return Promise.resolve(
      Response.json({
        metadata: {
          identifier,
          mediatype: 'movies',
          title:
            state === 'card-layout'
              ? '海岸线上的电影放映与摄影笔记'.repeat(12)
              : identifier,
        },
        files: [
          {
            name: 'feature.mp4',
            sha1: state === 'replaced' ? blue : red,
            length: state ? '8' : '30',
          },
          ...(state === 'multiple'
            ? [{ name: 'other.mp4', sha1: blue, length: '8' }]
            : []),
          ...(state === 'preferred' || state === 'missing-duration'
            ? [
                {
                  name: 'feature_512kb.mp4',
                  original: 'feature.mp4',
                  sha1: '4'.repeat(40),
                  ...(state === 'preferred' && { length: '8' }),
                },
              ]
            : []),
          ...(!state || state === 'card-layout'
            ? [{ name: '__ia_thumb.jpg' }]
            : []),
        ],
      }),
    )
  }
  if (
    url.origin === 'https://commons.wikimedia.org' &&
    url.pathname === '/w/api.php'
  ) {
    const state = catalogueState(url.searchParams.get('titles')?.slice(5))
    return Promise.resolve(
      Response.json({
        query: {
          pages: [
            {
              ns: 6,
              title: url.searchParams.get('titles'),
              videoinfo: [
                state
                  ? {
                      mime: 'video/mp4',
                      width: 192,
                      height: 108,
                      duration: 8,
                      sha1: state === 'replaced' ? blue : red,
                      url: 'https://upload.wikimedia.org/wikipedia/commons/x/feature.mp4',
                      derivatives:
                        state === 'preferred'
                          ? [
                              {
                                src: 'https://upload.wikimedia.org/wikipedia/commons/x/preferred.mp4',
                                type: 'video/mp4',
                                height: 480,
                              },
                            ]
                          : [],
                    }
                  : {
                      mime: 'application/ogg',
                      width: 144,
                      height: 256,
                      sha1: '2'.repeat(40),
                      url: 'https://upload.wikimedia.org/wikipedia/commons/x/sample.ogv',
                      derivatives: [
                        {
                          src: 'https://upload.wikimedia.org/wikipedia/commons/transcoded/sample.webm',
                          type: 'video/webm',
                          height: 256,
                        },
                      ],
                    },
              ],
            },
          ],
        },
      }),
    )
  }
  return previous(input, init)
}
