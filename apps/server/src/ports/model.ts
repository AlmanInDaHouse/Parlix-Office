import { readFileSync } from 'node:fs'
import type { Session } from '@office/contracts/api'
import { createOpenRouter } from '@openrouter/ai-sdk-provider'
import type { LanguageModel, ProviderMetadata } from 'ai'
import * as z from 'zod'

export const MODEL_ROLES = ['orchestrator', 'worker', 'reviewer'] as const
export type ModelRole = (typeof MODEL_ROLES)[number]

/** A model for one role, and what has to be known about it before calling. */
export interface RoleModel {
  /** Its name, for «qué sabía cuando lo hizo» and for the list of what each one costs. */
  name: string
  model: Exclude<LanguageModel, string>
  /** The most it can write in one answer, with what it thinks. */
  maxOutputTokens: number
  timeoutMs: number
  /** The most that a call of this size can cost. It is what gets reserved. */
  ceilingUsd(bytes: number): number
  /** What a call has cost, as its answer says. Null when it does not say. */
  costUsd(metadata: ProviderMetadata | undefined): number | null
}

export interface ModelPort {
  /** What `session.models` tells everybody. */
  readonly kind: Session['models']
  forRole(role: ModelRole): RoleModel
}

const RoleSettings = z.strictObject({
  /**
   * As OpenRouter calls it. Without «:», because what goes behind changes who serves it and with what
   * rules: `:free` may train with what it is told, `:online` takes it to a search engine. And none of
   * its own, such as `openrouter/auto`: they choose another one, and nobody would know which.
   */
  model: z.string().regex(/^(?!openrouter\/)[a-z0-9-]+\/[a-z0-9._-]+$/),
  usdPerMillionInput: z.number().positive(),
  usdPerMillionOutput: z.number().positive(),
  maxOutputTokens: z.int().min(256).max(64_000),
  timeoutSeconds: z.int().min(5).max(600),
})
const ModelsFile = z
  .strictObject({
    note: z.string().optional(),
    orchestrator: RoleSettings,
    worker: RoleSettings,
    reviewer: RoleSettings,
  })
  .refine(({ worker, reviewer }) => worker.model !== reviewer.model, {
    path: ['reviewer', 'model'],
    message: 'Quien revisa no puede ser el mismo modelo que trabaja',
  })
export type ModelSettings = Record<ModelRole, z.infer<typeof RoleSettings>>

export function parseModels(value: unknown): ModelSettings {
  const { success, data, error } = ModelsFile.safeParse(value)
  if (!success) throw new Error(`apps/server/models.json no vale:\n${z.prettifyError(error)}`)
  const { note: _, ...roles } = data
  return roles
}

export const readModels = () =>
  parseModels(JSON.parse(readFileSync(new URL('../../models.json', import.meta.url), 'utf8')))

const OPENROUTER = 'https://openrouter.ai'
/** What a provider adds on its own: the template of a conversation and how tools are used. */
const EXTRA_TOKENS = 2000

/** The models of `models.json` by OpenRouter, where nothing is kept nor used to train (ADR 009). */
export function openOpenRouter({
  apiKey,
  roles = readModels(),
  fetch = globalThis.fetch,
}: {
  apiKey: string
  roles?: ModelSettings
  fetch?: typeof globalThis.fetch
}): ModelPort {
  // Without `appName`, `appUrl` nor `user`: nobody there needs to know who is asking.
  const openRouter = createOpenRouter({
    apiKey,
    compatibility: 'strict',
    baseURL: `${OPENROUTER}/api/v1`,
    fetch: onlyWithoutRetention(fetch),
  })
  return {
    kind: 'live',
    forRole(role) {
      const { model, usdPerMillionInput, usdPerMillionOutput, maxOutputTokens, timeoutSeconds } =
        roles[role]
      return {
        name: model,
        model: openRouter.chat(model, {
          provider: {
            zdr: true,
            data_collection: 'deny',
            // One that ignores the format of the answer or the tools would not be of any use.
            require_parameters: true,
            // Nobody serves it for more than what has been reserved.
            max_price: { prompt: usdPerMillionInput, completion: usdPerMillionOutput, request: 0 },
          },
          // So that the answer says what it has cost.
          usage: { include: true },
        }),
        maxOutputTokens,
        timeoutMs: timeoutSeconds * 1000,
        // A token is never less than one byte, so this is always more than what will be charged.
        ceilingUsd: (bytes) =>
          ((bytes + EXTRA_TOKENS) * usdPerMillionInput + maxOutputTokens * usdPerMillionOutput) /
          1e6,
        costUsd: (metadata) => {
          const cost = OpenRouterMetadata.safeParse(metadata)
          return cost.success ? cost.data.openrouter.usage.cost : null
        },
      }
    },
  }
}

const OpenRouterMetadata = z.object({
  openrouter: z.object({ usage: z.object({ cost: z.number().nonnegative() }) }),
})

const Private = z.object({
  provider: z.object({ zdr: z.literal(true), data_collection: z.literal('deny') }),
})

/**
 * The last thing before a request leaves. Whoever wrote it, and whatever a library changed on the way,
 * it only goes to OpenRouter and only if it says that nothing is kept nor used to train.
 */
export function onlyWithoutRetention(send: typeof globalThis.fetch): typeof globalThis.fetch {
  return async (input, init) => {
    const { origin } = new URL(input instanceof Request ? input.url : input)
    if (origin !== OPENROUTER) {
      throw new Error('Una petición para un modelo solo sale hacia OpenRouter.')
    }
    if (!Private.safeParse(bodyOf(init)).success) {
      throw new Error('Petición sin retención cero o sin prohibir el entrenamiento: no sale.')
    }
    return send(input, { ...init, redirect: 'error' })
  }
}

function bodyOf(init: RequestInit | undefined): unknown {
  try {
    return JSON.parse(String(init?.body))
  } catch {
    return null
  }
}
