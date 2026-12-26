import { EVENT_STREAM_NAME, EVENT_STREAM_PATH } from '@office/contracts/api'
import { streamSSE } from 'hono/streaming'
import { type EventHub, lastSequence, readEvents } from '../events/index.ts'
import type { Api } from './api.ts'

const HEARTBEAT_MS = 15_000
const BATCH = 200

/**
 * The live channel. It starts after `Last-Event-ID` (the browser sends it on its own when it
 * reconnects) or `?after=`, and always reads from the table, so nothing is lost or sent twice.
 */
export function eventStream(api: Api, hub: EventHub) {
  api.app.get(EVENT_STREAM_PATH, async (c) => {
    const context = await api.authenticate(c.req.raw)
    const asked = Number(c.req.header('Last-Event-ID') ?? c.req.query('after'))
    let cursor =
      Number.isSafeInteger(asked) && asked >= 0
        ? asked
        : await context.run(lastSequence, { readOnly: true })

    c.header('X-Accel-Buffering', 'no')
    return streamSSE(c, async (stream) => {
      const subscription = hub.subscribe(context.orgId)
      stream.onAbort(() => subscription.close())
      try {
        await stream.write('retry: 1000\n\n')
        while (!stream.aborted && !stream.closed) {
          const events = await context.run(
            (tx) => readEvents(tx, { after: cursor, limit: BATCH }),
            { readOnly: true },
          )
          for (const event of events) {
            await stream.writeSSE({
              id: String(event.seq),
              event: EVENT_STREAM_NAME,
              data: JSON.stringify(event),
            })
            cursor = event.seq
          }
          if (events.length === BATCH) continue
          if ((await subscription.next(HEARTBEAT_MS)) === 'timeout')
            await stream.write(': sigo\n\n')
        }
      } finally {
        subscription.close()
      }
    })
  })
}
