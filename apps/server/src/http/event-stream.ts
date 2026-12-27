import { EVENT_STREAM_NAME, EVENT_STREAM_PATH } from '@office/contracts/api'
import { streamSSE } from 'hono/streaming'
import { type EventHub, lastSequence, readEvents } from '../events/index.ts'
import type { Api } from './api.ts'
import { ApiFailure } from './failure.ts'

const HEARTBEAT_MS = 15_000
const BATCH = 200

/**
 * The live channel. It starts after `Last-Event-ID` (the browser sends it on its own when it
 * reconnects) or `?after=`, and always reads from the table, so nothing is lost or sent twice.
 *
 * It lasts as long as the access does: whoever is removed, signs out or moves to another company in
 * another window stops receiving at once, because the session is looked up again before each delivery.
 */
export function eventStream(api: Api, hub: EventHub) {
  api.app.get(EVENT_STREAM_PATH, async (c) => {
    const { orgId, run } = await api.authenticate(c.req.raw)
    const asked = parseEventId(c.req.header('Last-Event-ID') ?? c.req.query('after'))
    if (asked?.orgId && asked.orgId !== orgId) {
      // Numbers are per company. Refusing makes the page take a new snapshot instead of mixing them.
      throw new ApiFailure(
        'conflict',
        'Has cambiado de empresa: hay que volver a cargar la oficina.',
      )
    }
    let cursor = asked?.seq ?? (await run(lastSequence, { readOnly: true }))
    const idOf = (seq: number) => `${orgId}:${seq}`

    const keepsAccess = async () => {
      try {
        return (await api.authenticate(c.req.raw)).orgId === orgId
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
