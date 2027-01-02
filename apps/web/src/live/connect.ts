import { OfficeEvent } from '@office/contracts'
import { EVENT_STREAM_NAME, EVENT_STREAM_PATH } from '@office/contracts/api'
import { focusManager } from '@tanstack/react-query'
import { call, isRefusal } from '../api/client.ts'
import { inThisCompany } from '../api/company.ts'
import { receive, useLive } from './store.ts'

const RETRY_MS = 1500
const LATE_MS = 1000
/** Coming back to the window after longer than this, the office is asked for again. */
const OLD_MS = 60_000

/** What the rest of the screen has to know. */
export interface Freshness {
  event(event: OfficeEvent): void
  /** The connection was lost for a while: anything may have changed. */
  everything(): void
}

let reload: (() => void) | null = null

/**
 * For changes in what the office has: an agent, a person, a department. They are not events, so
 * whoever makes one asks for the office again. Other windows do it on coming back to them.
 */
export function reloadOffice() {
  reload?.()
}

/**
 * Keeps the store up to date: a snapshot first and then the stream from that exact point. The browser
 * reconnects on its own and asks for what it missed; if it gives up, this starts again from scratch.
 * It only stops when the server says that whoever is looking has no access.
 */
export function connectLive(fresh?: Freshness): () => void {
  let source: EventSource | null = null
  let retry: ReturnType<typeof setTimeout> | undefined
  let late: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let lost = false
  let askedAt = 0
  let turn = 0

  const close = () => {
    clearTimeout(retry)
    clearTimeout(late)
    source?.close()
    source = null
  }
  const restart = () => {
    close()
    lost = true
    useLive.setState({ connection: 'reconnecting' })
    retry = setTimeout(start, RETRY_MS)
  }

  async function start() {
    const mine = ++turn
    const isOld = () => stopped || mine !== turn
    askedAt = Date.now()
    // An event that arrived before the snapshot could be newer than it, and the office would go back.
    close()
    // It is a moment and nobody notices. When it is more than that, it has to be said.
    late = setTimeout(() => {
      if (useLive.getState().connection === 'live') useLive.setState({ connection: 'reconnecting' })
    }, LATE_MS)
    const seen = useLive.getState().snapshot?.seq ?? null
    try {
      const snapshot = await call('getSnapshot')
      if (isOld()) return
      useLive.setState({ snapshot })
      follow(snapshot.seq)
      // What came inside the snapshot has not gone through `fresh.event`.
      // Not even the first time: the lists were asked for on their own, maybe just before it happened.
      if (lost || snapshot.seq !== seen) fresh?.everything()
      lost = false
    } catch (error) {
      if (isOld()) return
      if (!isRefusal(error)) return restart()
      close()
      useLive.setState({ connection: 'closed', snapshot: null, recent: [] })
    }
  }

  function follow(seq: number) {
    const stream = new EventSource(inThisCompany(`${EVENT_STREAM_PATH}?after=${seq}`))
    source = stream
    stream.onopen = () => {
      clearTimeout(late)
      useLive.setState({ connection: 'live' })
    }
    stream.onerror = () => {
      if (stream.readyState === EventSource.CLOSED) restart()
      else useLive.setState({ connection: 'reconnecting' })
    }
    stream.addEventListener(EVENT_STREAM_NAME, (message) => {
      const event = OfficeEvent.parse(JSON.parse((message as MessageEvent<string>).data))
      const next = receive(useLive.getState(), event)
      if (next === 'gap') return restart()
      useLive.setState(next)
      fresh?.event(event)
    })
  }

  reload = () => void start()
  const unsubscribe = focusManager.subscribe((focused) => {
    if (focused && Date.now() - askedAt > OLD_MS) void start()
  })
  void start()
  return () => {
    stopped = true
    reload = null
    unsubscribe()
    close()
  }
}
