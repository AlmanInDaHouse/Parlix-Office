import { generateText } from 'ai'
import { describe, expect, it, vi } from 'vitest'
import { openModels } from '../../src/modules/agents/model/open.ts'
import {
  MODEL_ROLES,
  type ModelPort,
  onlyWithoutRetention,
  openOpenRouter,
  parseModels,
  readModels,
} from '../../src/ports/model.ts'

/** What OpenRouter answers to a question, as its documentation says. */
const answer = (change: Record<string, unknown> = {}) => ({
  id: 'gen-1',
  model: 'prueba/uno',
  object: 'chat.completion',
  created: 1_766_800_000,
  choices: [
    { index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Buenos días' } },
  ],
  usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15, cost: 0.00042 },
  ...change,
})
const role = {
  model: 'prueba/uno',
  usdPerMillionInput: 2,
  usdPerMillionOutput: 10,
  maxOutputTokens: 1000,
  timeoutSeconds: 60,
}
const roles = {
  orchestrator: role,
  worker: { ...role, model: 'prueba/dos' },
  reviewer: { ...role, model: 'prueba/tres' },
}

/** OpenRouter without a network: keeps every request that would have left. */
function fakeOpenRouter(body: object = answer(), status = 200) {
  const sent: {
    url: string
    headers: Headers
    init: RequestInit
    body: Record<string, unknown>
  }[] = []
  const fetch = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    sent.push({
      url: String(url),
      headers: new Headers(init.headers),
      init,
      body: JSON.parse(String(init.body)),
    })
    return Response.json(body, { status })
  })
  const port = openOpenRouter({
    apiKey: 'clave-de-prueba',
    roles,
    fetch: fetch as typeof globalThis.fetch,
  })
  return { port, sent, fetch }
}
const ask = (port: ModelPort, options: Partial<Parameters<typeof generateText>[0]> = {}) =>
  generateText({
    model: port.forRole('worker').model,
    prompt: 'Hola',
    maxRetries: 0,
    ...options,
  } as Parameters<typeof generateText>[0])

describe('what leaves for OpenRouter', () => {
  it('says that nothing is kept nor used to train, and how much is paid at most', async () => {
    const { port, sent } = fakeOpenRouter()
    await ask(port)
    expect(sent).toHaveLength(1)
    expect(sent[0]?.url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(sent[0]?.body).toMatchObject({
      model: 'prueba/dos',
      provider: {
        zdr: true,
        data_collection: 'deny',
        require_parameters: true,
        max_price: { prompt: 2, completion: 10, request: 0 },
      },
      // Without asking for it, nobody promises that the answer says what it has cost.
      usage: { include: true },
    })
  })

  it('says it in every role, also when the answer comes word by word', async () => {
    const { port, sent } = fakeOpenRouter()
    for (const name of MODEL_ROLES) {
      const { model } = port.forRole(name)
      const call = { prompt: [{ role: 'user', content: [{ type: 'text', text: 'Hola' }] }] }
      await model.doGenerate(call as never)
      await Promise.resolve(model.doStream(call as never)).catch(() => {})
    }
    expect(sent.map(({ body }) => body.model)).toEqual(
      ['uno', 'uno', 'dos', 'dos', 'tres', 'tres'].map((name) => `prueba/${name}`),
    )
    for (const { body } of sent) {
      expect(body.provider).toMatchObject({ zdr: true, data_collection: 'deny' })
    }
  })

  it.each([
    ['without zero retention', { zdr: false, data_collection: 'deny' }],
    ['letting them train', { zdr: true, data_collection: 'allow' }],
    ['with neither', {}],
    ['with nothing at all', null],
  ])('does not leave %s, whoever asks for it', async (_, provider) => {
    const { port, fetch } = fakeOpenRouter()
    const asked = ask(port, { providerOptions: { openrouter: { provider } } })
    await expect(asked).rejects.toThrow(/retención cero/)
    expect(fetch).not.toHaveBeenCalled()
  })

  // The address is written in the port, but what sends the request is a library that somebody updates.
  it.each([
    'https://proveedor.example/api/v1/chat/completions',
    'https://openrouter.ai.proveedor.example/api/v1/chat/completions',
    'http://openrouter.ai/api/v1/chat/completions',
  ])('does not leave for %s, whoever changes the address', async (address) => {
    const send = vi.fn()
    const body = JSON.stringify({ provider: { zdr: true, data_collection: 'deny' } })
    await expect(onlyWithoutRetention(send)(address, { body })).rejects.toThrow(/OpenRouter/)
    expect(send).not.toHaveBeenCalled()
  })

  it('does not go anywhere else, not even when they send it there', async () => {
    const { port, sent } = fakeOpenRouter()
    await ask(port)
    expect(sent[0]?.init.redirect).toBe('error')
    const headers = [...(sent[0]?.headers.keys() ?? [])]
    // Who we are is nobody's business: neither the page nor the name of the product.
    expect(headers.filter((name) => /referer|title|origin/.test(name))).toEqual([])
    expect(sent[0]?.headers.get('authorization')).toBe('Bearer clave-de-prueba')
  })
})

it('without a key the models are the simulated ones, and with it the real ones: it is said which', () => {
  expect(openModels({ apiKey: null, atOnce: true }).kind).toBe('simulated')
  expect(openModels({ apiKey: 'clave-de-prueba', atOnce: true }).kind).toBe('live')
})

it('the simulated one takes its time when there is somebody watching, or nobody would see it work', async () => {
  const isStillThinking = async (atOnce: boolean) => {
    const leave = new AbortController()
    const asked = ask(openModels({ apiKey: null, atOnce }), { abortSignal: leave.signal }).then(
      () => false,
      () => false,
    )
    const later = new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 300))
    const isThinking = await Promise.race([asked, later])
    leave.abort()
    return isThinking
  }
  expect(await isStillThinking(false)).toBe(true)
  expect(await isStillThinking(true)).toBe(false)
})

it('each role waits for its answer as long as models.json says, in seconds', () => {
  const { port } = fakeOpenRouter()
  expect(port.forRole('worker')).toMatchObject({ timeoutMs: 60_000, maxOutputTokens: 1000 })
})

describe('what a call costs', () => {
  it('is what the answer says, or unknown when it does not say', async () => {
    const { port } = fakeOpenRouter()
    const { costUsd } = port.forRole('worker')
    const { finalStep } = await ask(port)
    expect(costUsd(finalStep.providerMetadata)).toBe(0.00042)

    const { usage: _, ...withoutUsage } = answer()
    const silent = fakeOpenRouter(withoutUsage)
    const { finalStep: other } = await ask(silent.port)
    expect(costUsd(other.providerMetadata)).toBeNull()
    expect(costUsd(undefined)).toBeNull()
    expect(costUsd({ openrouter: { usage: { cost: -1 } } })).toBeNull()
  })

  it('can never be more than its ceiling, because no piece of text weighs less than one byte', () => {
    const { ceilingUsd } = fakeOpenRouter().port.forRole('worker')
    const written = (1000 * 10) / 1e6
    expect(ceilingUsd(0)).toBeGreaterThan(written)
    expect(ceilingUsd(1_000_000) - ceilingUsd(0)).toBeCloseTo(2, 10)
  })
})

describe('models.json', () => {
  it('has a model for each role, and whoever reviews is not the one who works', () => {
    const models = readModels()
    expect(Object.keys(models).toSorted()).toEqual([...MODEL_ROLES].toSorted())
    expect(models.reviewer.model).not.toBe(models.worker.model)
  })

  it('leaves a normal turn well inside what a task can spend', () => {
    const port = openOpenRouter({ apiKey: 'x', roles: readModels() })
    for (const name of MODEL_ROLES) {
      expect(port.forRole(name).ceilingUsd(60_000), name).toBeLessThan(0.25 / 4)
    }
  })

  it.each([
    ['a role is missing', { ...roles, reviewer: undefined }],
    ['the reviewer is the worker', { ...roles, reviewer: roles.worker }],
    ['it does not say what it costs', { ...roles, worker: { ...role, usdPerMillionInput: 0 } }],
    // «:free» trains with what it is told, and «:online» takes it to a search engine.
    ['it asks for another way of serving it', { ...roles, worker: { ...role, model: 'a/b:free' } }],
    // It chooses another one each time: nobody would know who has worked, nor that it is not who reviews.
    [
      'the model is one that chooses a model',
      { ...roles, worker: { ...role, model: 'openrouter/auto' } },
    ],
  ])('is not accepted when %s', (_, wrong) => {
    expect(() => parseModels(wrong)).toThrow(/models\.json/)
  })
})
