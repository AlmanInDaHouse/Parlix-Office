import { EVENT_STREAM_NAME, EVENT_STREAM_PATH } from '@office/contracts/api'
import { streamSSE } from 'hono/streaming'
import { type EventHub, lastSequence, readEvents } from '../events/index.ts'
import { report } from '../report.ts'
import type { Api } from './api.ts'
import { ApiFailure } from './failure.ts'

const HEARTBEAT_MS = 15_000
const BATCH = 200

/**
 * The live channel. It starts after `Last-Event-ID` (the browser sends it on its own when it
 * reconnects) or `?after=`, and always reads from the table, so nothing is lost or sent twice.
 *
 * It lasts as long as the access does: whoever signs out or is taken out of this company stops
 * receiving at once, because they are looked up again before each delivery. What they do in another
 * window, looking at another company, does not reach this one.
 */
export function eventStream(api: Api, hub: EventHub) {
  const route = { method: 'get', path: EVENT_STREAM_PATH } as const
  api.stream(route, {}, async (c, { orgId, run }) => {
    const asked = parseEventId(c.req.header('Last-Event-ID') ?? c.req.query('after'))
    if (asked?.orgId && asked.orgId !== orgId) {
      // Numbers are per company. Refusing makes the page take a new snapshot instead of mixing them.
      throw new ApiFailure(
        'conflict',
        'Esa posición es de otra empresa: hay que volver a cargar la oficina.',
      )
    }
    let cursor = asked?.seq ?? (await run(lastSequence, { readOnly: true }))
    const idOf = (seq: number) => `${orgId}:${seq}`

    const keepsAccess = async () => {
      try {
        await api.enter(c.req.raw, orgId)
        return true
      } catch (error) {
        if (error instanceof ApiFailure) return false
        throw error
      }
    }

    c.header('X-Accel-Buffering', 'no')
    return streamSSE(c, async (stream) => {
      const subscription = hub.subscribe(orgId)
      stream.onAbort(() => subscription.close())
      try {
        await stream.write(`retry: 1000\nid: ${idOf(cursor)}\n\n`)
        while (!stream.aborted && !stream.closed) {
          const events = await run((tx) => readEvents(tx, { after: cursor, limit: BATCH }), {
            readOnly: true,
          })
          // After reading and before sending: what goes out was written while they could still see it.
          if (!(await keepsAccess())) break
          for (const event of events) {
            await stream.writeSSE({
              id: idOf(event.seq),
              event: EVENT_STREAM_NAME,
              data: JSON.stringify(event),
            })
            cursor = event.seq
          }
          if (events.length === BATCH) continue
          if ((await subscription.next(HEARTBEAT_MS)) === 'timeout')
            await stream.write(': sigo\n\n')
        }
      } catch (error) {
        // Left to Hono, it would be written whole. The browser sees it end, and comes back by itself.
        report(`GET ${EVENT_STREAM_PATH}`, error)
      } finally {
        subscription.close()
      }
    })
  })
}

/** `company:sequence`, as the channel writes it, or the bare sequence of a snapshot. */
function parseEventId(text: string | undefined) {
  const [, orgId = null, seq] = text?.match(/^(?:([0-9a-f-]{36}):)?(\d{1,15})$/) ?? []
  return seq === undefined ? null : { orgId, seq: Number(seq) }
}
