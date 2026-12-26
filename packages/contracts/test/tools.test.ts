import { describe, expect, it } from 'vitest'
import * as z from 'zod'
import {
  Action,
  FINISH_TOOL,
  fromModelToolName,
  OrchestratorPlan,
  TOOLS,
  ToolName,
  toModelToolName,
  turnOutputs,
} from '../src/index.ts'

const names = ToolName.options

describe('what agents can do', () => {
  it.each([...names, FINISH_TOOL.name])(
    '%s has a name that models take and that comes back',
    (name) => {
      expect(Action.shape.tool.safeParse(name).success).toBe(true)
      expect(toModelToolName(name)).toMatch(/^[a-zA-Z0-9_-]{1,64}$/)
      expect(fromModelToolName(toModelToolName(name))).toBe(name)
    },
  )

  it.each(names)('%s can be described to a model', (name) => {
    const schema = z.toJSONSchema(TOOLS[name].input, { io: 'input' })
    expect(schema.type).toBe('object')
    expect(() => z.toJSONSchema(TOOLS[name].output)).not.toThrow()
  })

  it('has a closed list of ways to affect anything outside: today, answering a mail', () => {
    const effectful = names.filter((name) => !['read', 'internal'].includes(TOOLS[name].effect))
    expect(effectful).toEqual(['mail.reply'])
  })

  it('does not let whoever answers a mail choose who gets it', () => {
    expect(Object.keys(TOOLS['mail.reply'].input.shape).sort()).toEqual(['body', 'threadId'])
  })
})

describe('what each turn answers', () => {
  it.each(Object.entries(turnOutputs))('%s can be asked of any model', (_name, schema) => {
    const json = z.toJSONSchema(schema)
    // Strict structured output wants every property to be required: absent is null, not missing.
    const check = (node: unknown): void => {
      if (node === null || typeof node !== 'object') return
      const { properties, required } = node as { properties?: object; required?: string[] }
      if (properties) expect([...(required ?? [])].sort()).toEqual(Object.keys(properties).sort())
      for (const value of Object.values(node)) check(value)
    }
    check(json)
  })

  const plan = {
    title: 'Oferta para seis despachos',
    summary: 'Pide presupuesto de climatización.',
    decision: 'work',
    steps: [{ agentId: 'a-3', title: 'Preparar la oferta', instruction: 'Usa la tarifa vigente.' }],
    handoffTo: 'r-2',
    question: null,
    closeReason: null,
  }
  const accepts = (change: object) => OrchestratorPlan.safeParse({ ...plan, ...change }).success

  it('takes a plan with steps, a direct handoff, a question or a close', () => {
    expect(accepts({})).toBe(true)
    expect(accepts({ steps: [] })).toBe(true)
    expect(accepts({ decision: 'ask', question: { text: '¿Quién lo lleva?', options: [] } })).toBe(
      true,
    )
    expect(accepts({ decision: 'close', closeReason: 'Es publicidad.' })).toBe(true)
  })

  it('refuses a plan that does nothing or says two things at once', () => {
    expect(accepts({ steps: [], handoffTo: null })).toBe(false)
    expect(accepts({ decision: 'ask' })).toBe(false)
    expect(accepts({ closeReason: 'Es publicidad.' })).toBe(false)
  })

  it('has nowhere to name a person: only a responsibility', () => {
    expect(JSON.stringify(z.toJSONSchema(OrchestratorPlan))).not.toMatch(/person/i)
  })
})
