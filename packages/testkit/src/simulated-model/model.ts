import { setTimeout as wait } from 'node:timers/promises'
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4GenerateResult,
  LanguageModelV4StreamPart,
  LanguageModelV4Text,
  LanguageModelV4ToolCall,
  LanguageModelV4ToolResultOutput,
} from '@ai-sdk/provider'
import {
  fromModelToolName,
  parseContext,
  type StructuredTurn,
  toModelToolName,
  turnOutputs,
} from '@office/contracts'
import { think } from './brain.ts'
import type { SimulatedAnswer, SimulatedTurn } from './turn.ts'

export interface SimulatedModelOptions {
  /** How long it thinks. Zero in tests; a while in a demo, so that the office can be seen working. */
  thinkMs?: number
  /** Pause between the words of a streamed answer. */
  wordMs?: number
  /** What each call costs. It is nothing, but a test needs a budget that runs out. */
  usdPerCall?: number
  /** For tests: sees every call first, and can wait, fail or answer something else. */
  intercept?: (
    turn: SimulatedTurn,
    call: number,
  ) => SimulatedAnswer | undefined | Promise<SimulatedAnswer | undefined>
}

type Content = LanguageModelV4Text | LanguageModelV4ToolCall

/** Stands in for a model wherever the AI SDK takes one. Nothing leaves this computer. */
export function createSimulatedModel(options: SimulatedModelOptions = {}): LanguageModelV4 {
  const { thinkMs = 0, wordMs = 0, usdPerCall = 0, intercept } = options
  let calls = 0

  async function answer(
    call: LanguageModelV4CallOptions,
  ): Promise<Omit<LanguageModelV4GenerateResult, 'content'> & { content: Content[] }> {
    calls += 1
    const turn = understand(call)
    if (thinkMs > 0) await wait(thinkMs, undefined, { signal: call.abortSignal })
    call.abortSignal?.throwIfAborted()
    const content = toContent((await intercept?.(turn, calls)) ?? think(turn), calls)
    const input = Math.ceil(JSON.stringify(call.prompt).length / 4)
    const output = Math.ceil(JSON.stringify(content).length / 4)
    const usesTools = content.some(({ type }) => type === 'tool-call')
    return {
      content,
      finishReason: { unified: usesTools ? 'tool-calls' : 'stop', raw: undefined },
      usage: {
        inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: output, text: output, reasoning: 0 },
      },
      providerMetadata: { simulated: { costUsd: usdPerCall } },
      warnings: [],
    }
  }

  return {
    specificationVersion: 'v4',
    provider: 'simulated',
    modelId: 'simulado',
    supportedUrls: {},
    doGenerate: answer,
    async doStream(call) {
      const { content, warnings, ...end } = await answer(call)
      const parts: LanguageModelV4StreamPart[] = [{ type: 'stream-start', warnings }]
      for (const [index, item] of content.entries()) {
        if (item.type !== 'text') {
          parts.push(item)
          continue
        }
        const id = `t${index}`
        parts.push({ type: 'text-start', id })
        for (const delta of item.text.match(/\S+\s*|\s+/g) ?? [])
          parts.push({ type: 'text-delta', id, delta })
        parts.push({ type: 'text-end', id })
      }
      parts.push({ type: 'finish', ...end })
      return {
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          async start(controller) {
            for (const part of parts) {
              if (part.type === 'text-delta' && wordMs > 0)
                await wait(wordMs, undefined, { signal: call.abortSignal })
              controller.enqueue(part)
            }
            controller.close()
          },
        }),
      }
    },
  }
}

function understand({ prompt, tools, responseFormat }: LanguageModelV4CallOptions): SimulatedTurn {
  const turn: SimulatedTurn = {
    parts: [],
    output: null,
    tools: (tools ?? []).map(({ name }) => fromModelToolName(name)),
    used: [],
    conversation: [],
  }
  if (responseFormat?.type === 'json') {
    const name = responseFormat.name ?? ''
    if (!Object.hasOwn(turnOutputs, name))
      throw new Error(`El modelo simulado no conoce la respuesta «${name}»`)
    turn.output = name as StructuredTurn
  }
  const inputs = new Map<string, unknown>()
  const said = (from: 'person' | 'agent', text: string) => {
    const parts = parseContext(text)
    if (parts.length > 0) turn.parts.push(...parts)
    else if (text.trim()) turn.conversation.push({ from, text })
  }
  for (const message of prompt) {
    if (message.role === 'system') {
      turn.parts.push(...parseContext(message.content))
      continue
    }
    // Only what was done since the person last spoke belongs to this turn.
    if (message.role === 'user') turn.used = []
    for (const part of message.content) {
      if (part.type === 'text') said(message.role === 'user' ? 'person' : 'agent', part.text)
      if (part.type === 'tool-call') inputs.set(part.toolCallId, part.input)
      if (part.type === 'tool-result') {
        turn.used.push({
          tool: fromModelToolName(part.toolName),
          input: inputs.get(part.toolCallId),
          ...resultOf(part.output),
        })
      }
    }
  }
  return turn
}

function resultOf(result: LanguageModelV4ToolResultOutput): {
  output: unknown
  failed: string | null
} {
  switch (result.type) {
    case 'json':
      return { output: result.value, failed: null }
    case 'text':
      // `renderToolOutput` gives JSON as text.
      return { output: JSON.parse(result.value), failed: null }
    case 'execution-denied':
      return { output: null, failed: result.reason ?? 'No está permitido.' }
    case 'error-text':
      // Streaming writes the kind of error in front.
      return { output: null, failed: result.value.replace(/^Error: /, '') }
    case 'error-json':
      return { output: null, failed: JSON.stringify(result.value) }
    case 'content':
      throw new Error('El modelo simulado no sabe leer ficheros')
  }
}

function toContent(answer: SimulatedAnswer, call: number): Content[] {
  if (answer.kind === 'text') return [{ type: 'text', text: answer.text }]
  if (answer.kind === 'data') return [{ type: 'text', text: JSON.stringify(answer.data) }]
  return answer.calls.map(({ tool, input }, index) => ({
    type: 'tool-call',
    toolCallId: `simulada-${call}-${index + 1}`,
    toolName: toModelToolName(tool),
    input: JSON.stringify(input),
  }))
}
