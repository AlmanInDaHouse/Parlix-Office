import { OfficeEvent } from '@office/contracts'
import { EVENT_STREAM_NAME, EVENT_STREAM_PATH } from '@office/contracts/api'
import { call, isRefusal } from '../api/client.ts'
import { receive, useLive } from './store.ts'

const RETRY_MS = 1500

/**
 * Keeps the store up to date: a snapshot first and then the stream from that exact point. The browser
 * reconnects on its own and asks for what it missed; if it gives up, this starts again from scratch.
 * It only stops when the server says that whoever is looking has no access.
 */
export function connectLive(): () => void {
  let source: EventSource | null = null
  let retry: ReturnType<typeof setTimeout> | undefined
  let stopped = false

  const restart = () => {
    source?.close()
    source = null
    if (stopped) return
    useLive.setState({ connection: 'reconnecting' })
    clearTimeout(retry)
    retry = setTimeout(start, RETRY_MS)
  }

  async function start() {
    try {
      const snapshot = await call('getSnapshot')
      if (stopped) return
      useLive.setState({ snapshot })
      source = new EventSource(`${EVENT_STREAM_PATH}?after=${snapshot.seq}`)
    } catch (error) {
      if (stopped) return
      if (isRefusal(error)) useLive.setState({ connection: 'closed', snapshot: null, recent: [] })
      else restart()
      return
    }
    source.onopen = () => useLive.setState({ connection: 'live' })
    source.onerror = () => {
      if (source?.readyState === EventSource.CLOSED) restart()
      else useLive.setState({ connection: 'reconnecting' })
    }
    source.addEventListener(EVENT_STREAM_NAME, (message) => {
      const event = OfficeEvent.parse(JSON.parse((message as MessageEvent<string>).data))
      const next = receive(useLive.getState(), event)
      if (next === 'gap') restart()
      else useLive.setState(next)
    })
  }

  void start()
  return () => {
    stopped = true
    clearTimeout(retry)
    source?.close()
  }
}
