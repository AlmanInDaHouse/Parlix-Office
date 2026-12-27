import {
  ApiError,
  CHAT_STREAM_NAME,
  CHAT_STREAM_PATH,
  type ChatRequest,
  ChatStreamEvent,
} from '@office/contracts/api'
import { ApiCallError } from './client.ts'
import { inThisCompany } from './company.ts'
import { readServerSentEvents } from './sse.ts'

/**
 * Sends a message to an agent and gives the answer as it arrives. Leaving the loop, or aborting,
 * only stops listening: the agent finishes and the whole answer is there next time (`getChat`).
 */
export async function* streamChat(
  agentId: string,
  request: ChatRequest,
  signal?: AbortSignal,
): AsyncGenerator<ChatStreamEvent> {
  const path = CHAT_STREAM_PATH.replace('{agentId}', encodeURIComponent(agentId))
  let response: Response
  try {
    response = await fetch(inThisCompany(path), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify(request),
      signal: signal ?? null,
    })
  } catch (error) {
    if (signal?.aborted) return
    throw new ApiCallError('offline', 'No hay conexión con el servidor.', undefined, error)
  }
  if (!response.ok || !response.body) {
    const { error } = ApiError.safeParse(await response.json().catch(() => null)).data ?? {}
    throw new ApiCallError(
      error?.code ?? 'internal',
      error?.message ?? 'El servidor no responde como se esperaba.',
      error?.issues,
    )
  }

  let ended = false
  try {
    for await (const { event, data } of readServerSentEvents(response.body)) {
      if (event !== CHAT_STREAM_NAME) continue
      const next = ChatStreamEvent.parse(JSON.parse(data))
      ended = next.type === 'finished' || next.type === 'failed'
      yield next
      // Something in between may keep the connection open long after the last word.
      if (ended) break
    }
  } catch (error) {
    if (signal?.aborted) return
    throw new ApiCallError('offline', 'Se ha cortado la conexión.', undefined, error)
  }
  if (!ended && !signal?.aborted)
    throw new ApiCallError('offline', 'Se ha cortado la conexión a mitad de la respuesta.')
}
