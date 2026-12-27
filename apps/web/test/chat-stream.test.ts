import type { ChatStreamEvent } from '@office/contracts/api'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { streamChat } from '../src/api/chat.ts'
import { workIn } from '../src/api/company.ts'
import { readServerSentEvents } from '../src/api/sse.ts'

const agentId = '0a000003-0000-4000-8000-000000000001'
const message = (from: 'person' | 'agent', text: string) => ({
  id: '0a000009-0000-4000-8000-000000000001',
  from,
  author: from === 'agent' ? 'Agente' : 'Marta',
  text,
  at: '2026-12-27T09:00:00Z',
  taskIds: [],
  failed: false,
})
const answer: ChatStreamEvent[] = [
  { type: 'received', message: message('person', '¿Cuánto dura la garantía?') },
  { type: 'text', delta: 'Tres años en equipos ' },
  { type: 'text', delta: 'y dos en la instalación.' },
  { type: 'finished', message: message('agent', 'Tres años en equipos y dos en la instalación.') },
]
const encode = (events: ChatStreamEvent[]) =>
  `: hola\n\n${events.map((e) => `event: chat\ndata: ${JSON.stringify(e)}\n\n`).join('')}`

/** A body that arrives in pieces of so many bytes, wherever they fall. */
function inPieces(text: string, size: number) {
  const bytes = new TextEncoder().encode(text)
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (let at = 0; at < bytes.length; at += size) controller.enqueue(bytes.slice(at, at + size))
      controller.close()
    },
  })
}
async function collect<T>(events: AsyncIterable<T>) {
  const all: T[] = []
  for await (const event of events) all.push(event)
  return all
}
const serve = (response: Response | Error) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (response instanceof Error) throw response
      return response
    }),
  )
afterEach(() => vi.unstubAllGlobals())

describe('the answer of an agent as it arrives', () => {
  it.each([1, 2, 7, 64, 100_000])('is the same in pieces of %i bytes', async (size) => {
    serve(new Response(inPieces(encode(answer), size)))
    expect(await collect(streamChat(agentId, { text: 'hola' }))).toEqual(answer)
  })

  it('ends with the last event, even if the server leaves the connection open', async () => {
    let closed = false
    const open = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(new TextEncoder().encode(encode(answer))),
      cancel: () => {
        closed = true
      },
    })
    serve(new Response(open))
    expect(await collect(streamChat(agentId, { text: 'hola' }))).toEqual(answer)
    expect(closed).toBe(true)
  })

  it('goes to the agent of that desk, in the body of a POST', async () => {
    workIn('o-1')
    serve(new Response(inPieces(encode(answer), 64)))
    await collect(streamChat(agentId, { text: '¿Cuánto dura la garantía?' }))
    const [url, init] = vi.mocked(fetch).mock.calls[0] ?? []
    expect(url).toBe(`/api/agents/${agentId}/chat?organization=o-1`)
    expect(init).toMatchObject({ method: 'POST', body: '{"text":"¿Cuánto dura la garantía?"}' })
  })

  it('says so when the server refuses, with its own words', async () => {
    const error = { code: 'forbidden', message: 'Solo hablas con agentes de tu departamento.' }
    serve(Response.json({ error }, { status: 403 }))
    await expect(collect(streamChat(agentId, { text: 'hola' }))).rejects.toMatchObject(error)
  })

  it('says so when it is cut halfway, instead of taking half an answer as good', async () => {
    serve(new Response(inPieces(encode(answer.slice(0, 2)), 64)))
    await expect(collect(streamChat(agentId, { text: 'hola' }))).rejects.toMatchObject({
      code: 'offline',
    })
  })

  it('says there is no connection, and keeps quiet when whoever asked has left', async () => {
    serve(new TypeError('failed to fetch'))
    await expect(collect(streamChat(agentId, { text: 'hola' }))).rejects.toMatchObject({
      code: 'offline',
    })
    const gone = AbortSignal.abort()
    expect(await collect(streamChat(agentId, { text: 'hola' }, gone))).toEqual([])
  })
})

describe('server-sent events', () => {
  it('take any kind of line end, several lines of data and events without a name', async () => {
    const text = 'data: uno\r\ndata: dos\r\n\r\nevent: x\rdata:tres\r\rdata: a medias'
    expect(await collect(readServerSentEvents(inPieces(text, 1)))).toEqual([
      { event: 'message', data: 'uno\ndos' },
      { event: 'x', data: 'tres' },
    ])
  })
})
