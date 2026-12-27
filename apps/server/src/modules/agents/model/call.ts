import {
  type ContextPart,
  FINISH_TOOL,
  fromModelToolName,
  type JsonValue,
  renderChatText,
  renderContext,
  renderToolOutput,
  type StructuredTurn,
  TOOLS,
  type ToolName,
  toModelToolName,
  turnOutputs,
} from '@office/contracts'
import {
  APICallError,
  generateText,
  type ModelMessage,
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  Output,
  type ToolModelMessage,
  type ToolSet,
  tool,
  wrapLanguageModel,
} from 'ai'
import * as z from 'zod'
import type { Database } from '../../../db/index.ts'
import type { EventHub } from '../../../events/index.ts'
import type { ModelPort, ModelRole, RoleModel } from '../../../ports/model.ts'
import { type BudgetStop, reserve, settle, type TurnRef } from '../budget.ts'
import { isHalted } from '../halts.ts'

/** The tools of an agent and the one that ends its turn, which is not a power and nobody grants. */
export type CallableTool = ToolName | typeof FINISH_TOOL.name

/** What a model is asked for: the next thing in a turn. */
export interface ModelAsk<T extends StructuredTurn | null = StructuredTurn | null> {
  role: ModelRole
  /** What the agent has been given, as the compiler left it. */
  parts: readonly ContextPart[]
  /** What has happened since in this same turn, in order. */
  rounds: readonly ModelRound[]
  tools: readonly CallableTool[]
  /** The data that it has to answer with. Null for a turn that ends with a tool. */
  output: T
}

/** One answer of the model, and what came back from the tools it asked for. */
export interface ModelRound {
  /** Just as it came. Nobody looks inside: some models need their own marks back to go on. */
  said: readonly JsonValue[]
  results: readonly ToolResult[]
}
export type ToolResult = { callId: string; tool: string } & (
  | { output: JsonValue }
  /** Why it was not done, for the model to know. */
  | { refused: string }
)

export interface ToolCall {
  callId: string
  tool: CallableTool
  input: JsonValue
}

/**
 * How a call has ended. What has to be known about one that did not go well is here and is not thrown: a
 * durable step that throws has failed for ever, and only says which one it was.
 */
export type ModelAnswer<T extends StructuredTurn | null = StructuredTurn | null> =
  | {
      status: 'done'
      said: JsonValue[]
      text: string
      calls: ToolCall[]
      /** Null when the turn has no data to answer with, or when it asks for tools first. */
      data: DataOf<T> | null
    }
  /** Somebody has stopped the agent. The same call is made again, whole, when it starts again. */
  | { status: 'halted' }
  | ({ status: 'over_budget' } & BudgetStop)
  | { status: 'timed_out' }
  /** It answered something that is not what was asked for. */
  | { status: 'invalid'; problem: string }
  | { status: 'failed'; problem: string; retry: boolean }
type DataOf<T> = T extends StructuredTurn ? z.infer<(typeof turnOutputs)[T]> : null

export type CallModel = <T extends StructuredTurn | null>(
  orgId: string,
  turn: TurnRef,
  ask: ModelAsk<T>,
  /** To leave it when the process is closing. Then it throws, and the whole step is done again. */
  signal?: AbortSignal,
) => Promise<ModelAnswer<T>>

interface Dependencies {
  database: Pick<Database, 'withOrg'>
  hub: Pick<EventHub, 'subscribe'>
  models: ModelPort
  now?: () => Date
}

/**
 * The only way to a model. Each call sets its money aside first and is put right afterwards, looks at
 * whether the agent is stopped before it starts, and cuts itself as soon as somebody stops it. It knows
 * nothing about flows: whoever calls decides when to try again.
 */
export function openModelCalls(dependencies: Dependencies): CallModel {
  return async (orgId, turn, ask, signal) => {
    const chosen = dependencies.models.forRole(ask.role)
    const request = toRequest(ask)
    // It listens from before looking for the first time: between the two, a stop would go unnoticed.
    const halts = watchHalts(dependencies, orgId, turn.agentId)
    const late = AbortSignal.timeout(chosen.timeoutMs)
    try {
      const result = await generateText({
        ...request,
        model: metered(dependencies, orgId, turn, chosen),
        maxOutputTokens: chosen.maxOutputTokens,
        // Each try is another call to pay for, and is asked for apart.
        maxRetries: 0,
        abortSignal: AbortSignal.any([halts.signal, late, ...(signal ? [signal] : [])]),
      })
      const calls = result.toolCalls.filter(({ invalid }) => !invalid)
      return {
        status: 'done',
        said: asJson(result.responseMessages) as JsonValue[],
        text: result.text,
        calls: calls.map(({ toolCallId, toolName, input }) => ({
          callId: toolCallId,
          tool: fromModelToolName(toolName) as CallableTool,
          input: asJson(input),
        })),
        data: (ask.output && result.toolCalls.length === 0 ? result.output : null) as never,
      }
    } catch (error) {
      if (signal?.aborted) throw error
      if (halts.signal.aborted) return halts.answer()
      if (late.aborted) return { status: 'timed_out' }
      if (error instanceof Unanswered) return error.answer
      if (NoObjectGeneratedError.isInstance(error) || NoOutputGeneratedError.isInstance(error)) {
        return { status: 'invalid', problem: explain(error) }
      }
      throw error
    } finally {
      halts.close()
    }
  }
}

/** Ends a call from inside the model, with the answer that has to be given for it. */
class Unanswered extends Error {
  readonly answer: Exclude<ModelAnswer, { status: 'done' }>

  constructor(answer: Exclude<ModelAnswer, { status: 'done' }>) {
    super(answer.status)
    this.answer = answer
  }
}

/** The model with a meter around it, so that there is no way to call it without paying. */
function metered(
  { database, now = () => new Date() }: Dependencies,
  orgId: string,
  turn: TurnRef,
  { name, model, ceilingUsd, costUsd }: RoleModel,
) {
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: 'v4',
      async wrapGenerate({ doGenerate, params: { prompt, tools, responseFormat } }) {
        const bytes = Buffer.byteLength(JSON.stringify({ prompt, tools, responseFormat }))
        const usageId = await database.withOrg(orgId, async (tx) => {
          if (await isHalted(tx, turn.agentId)) return null
          const reserved = await reserve(tx, turn, {
            model: name,
            usd: ceilingUsd(bytes),
            at: now(),
          })
          return 'stop' in reserved ? reserved.stop : reserved.usageId
        })
        if (usageId === null) throw new Unanswered({ status: 'halted' })
        if (typeof usageId !== 'string') {
          throw new Unanswered({ status: 'over_budget', ...usageId })
        }

        const putRight = (cost: Parameters<typeof settle>[2]) =>
          database
            .withOrg(orgId, (tx) => settle(tx, usageId, cost))
            // What was set aside stays, which is more, and the answer has already been paid for.
            // The failure itself is not told: it brings along what was being written.
            .catch(({ code, name }: NodeJS.ErrnoException) =>
              console.error(`No se ha podido ajustar el gasto ${usageId}: ${code ?? name}`),
            )
        try {
          const result = await doGenerate()
          await putRight({
            usd: costUsd(result.providerMetadata),
            inputTokens: result.usage.inputTokens.total ?? 0,
            outputTokens: result.usage.outputTokens.total ?? 0,
          })
          return result
        } catch (error) {
          if (wasRefused(error)) await putRight({ usd: 0, inputTokens: 0, outputTokens: 0 })
          throw new Unanswered({
            status: 'failed',
            problem: explain(error),
            retry: APICallError.isInstance(error) && error.isRetryable,
          })
        }
      },
      async wrapStream() {
        throw new Error('Palabra a palabra todavía no se reserva el gasto: llega con la spec 204.')
      },
    },
  })
}

/**
 * Whether it was told no before starting, so that nothing has been charged. When it broke or took too
 * long on their side nobody knows, and then it counts as spent.
 */
function wasRefused(error: unknown): boolean {
  const status = APICallError.isInstance(error) ? (error.statusCode ?? 0) : 0
  return status >= 400 && status < 500 && status !== 408
}

/** Not a poll: a notice wakes it, and a lost connection wakes everybody when it is back. */
const LOOK_AGAIN_MS = 60_000

/** Nobody cuts a call from outside: it looks by itself every time something happens in the company. */
function watchHalts({ database, hub }: Dependencies, orgId: string, agentId: string) {
  const cut = new AbortController()
  const subscription = hub.subscribe(orgId)
  let open = true
  let problem: unknown = null
  const watch = async () => {
    while (open) {
      await subscription.next(LOOK_AGAIN_MS)
      if (!open) return
      if (await database.withOrg(orgId, (tx) => isHalted(tx, agentId), { readOnly: true })) {
        return cut.abort()
      }
    }
  }
  watch().catch((error) => {
    // Whoever cannot find out whether it has been stopped does not go on.
    problem = error
    cut.abort()
  })
  return {
    signal: cut.signal,
    answer: (): Exclude<ModelAnswer, { status: 'done' }> =>
      problem === null
        ? { status: 'halted' }
        : { status: 'failed', problem: explain(problem), retry: true },
    close() {
      open = false
      subscription.close()
    },
  }
}

/** What reaches the model. There is no other place where it is written. */
function toRequest({ parts, rounds, tools, output }: ModelAsk) {
  const isReading = output === 'mail_reading'
  const hasMail = parts.some(({ kind }) => kind === 'mail')
  if ((hasMail && !isReading) || (isReading && tools.length > 0)) {
    throw new Error(
      'Quien lee el correo de un desconocido no tiene herramientas, y nadie más lo lee.',
    )
  }
  const isOrder = ({ kind, trusted }: ContextPart) => kind === 'instructions' && trusted
  const orders = parts.filter(isOrder)
  const given = parts.filter((part) => !isOrder(part))
  if (given.length === 0) throw new Error('Un turno sin nada que hacer no se le pide a un modelo.')
  const messages: ModelMessage[] = [
    { role: 'user', content: renderContext(given) },
    ...rounds.flatMap(({ said, results }) => [
      ...(said as unknown as ModelMessage[]),
      ...(results.length > 0 ? [toMessage(results)] : []),
    ]),
  ]
  return {
    ...(orders.length > 0 && { instructions: renderContext(orders) }),
    messages,
    tools: toToolSet(tools),
    ...(output && { output: Output.object({ name: output, schema: outputSchema(output) }) }),
  }
}

const outputSchema = (output: StructuredTurn) => turnOutputs[output] as z.ZodType

const toMessage = (results: readonly ToolResult[]): ToolModelMessage => ({
  role: 'tool',
  content: results.map((result) => ({
    type: 'tool-result',
    toolCallId: result.callId,
    toolName: toModelToolName(result.tool),
    output: { type: 'output' in result ? 'text' : 'error-text', value: readByModel(result) },
  })),
})

/** What a tool has answered, word for word as it is read. It is also what is left on record. */
export const readByModel = (result: ToolResult) =>
  'output' in result ? renderToolOutput(result.output) : renderChatText(result.refused)

/** Without `execute`: the model asks for them, and what happens next is up to the gate. */
const toToolSet = (names: readonly CallableTool[]): ToolSet =>
  Object.fromEntries(
    names.map((name) => {
      const { description, input } = name === FINISH_TOOL.name ? FINISH_TOOL : TOOLS[name]
      return [toModelToolName(name), tool({ description, inputSchema: input as z.ZodType })]
    }),
  )

const asJson = (value: unknown) => JSON.parse(JSON.stringify(value)) as JsonValue

/** What went wrong, for whoever looks at it later. When it is the format, exactly where. */
function explain(error: unknown): string {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    if (cause instanceof z.ZodError) return z.prettifyError(cause).slice(0, 1000)
  }
  return (error instanceof Error ? error.message : String(error)).slice(0, 1000)
}
