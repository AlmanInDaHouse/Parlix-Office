import type { MiddlewareHandler } from 'hono'
import { ApiFailure } from './failure.ts'

const READS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * Only our own web can write. The browser adds the session cookie to a request whatever page it comes
 * from, so the cookie alone does not say that the person meant it: the page has to be ours too.
 */
export function onlyFromOurWeb(webOrigin: string): MiddlewareHandler {
  return async (c, next) => {
    if (!READS.has(c.req.method) && !comesFrom(webOrigin, c.req.raw.headers)) {
      throw new ApiFailure(
        'forbidden',
        `Esto no se ha pedido desde Parlix Office. Ábrelo en ${webOrigin} y repítelo allí.`,
      )
    }
    await next()
  }
}

function comesFrom(webOrigin: string, headers: Headers) {
  const origin = headers.get('origin')
  if (origin !== null) return origin === webOrigin
  // Every browser says where a write comes from. Without it this is a program, which has no cookie of
  // anybody unless somebody has given it one.
  const site = headers.get('sec-fetch-site')
  return !headers.has('cookie') && (site === null || site === 'same-origin' || site === 'none')
}
