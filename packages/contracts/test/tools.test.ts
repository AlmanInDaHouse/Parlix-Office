import { describe, expect, it } from 'vitest'
import * as z from 'zod'
import {
  Action,
  FINISH_TOOL,
  fromModelToolName,
  MailEnvelope,
  ORCHESTRATOR_TOOLS,
  OrchestratorPlan,
  Review,
  TOOLS,
  ToolName,
  toModelToolName,
  turnOutputs,
} from '../src/index.ts'

const names = ToolName.options
const needsSomebody = (name: ToolName) => !['read', 'internal'].includes(TOOLS[name].effect)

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
    expect(names.filter(needsSomebody)).toEqual(['mail.reply'])
  })

  it('makes the agent say why it wants to do what a person may have to approve', () => {
    for (const name of names) {
      const input = TOOLS[name].input.shape
      expect([name, 'reason' in input]).toEqual([name, needsSomebody(name)])
    }
  })

  it('does not let whoever answers a mail choose who gets it, how it starts or who signs', () => {
    const chosen = Object.keys(TOOLS['mail.reply'].input.shape)
    expect(chosen.sort()).toEqual(['body', 'reason', 'threadId'])
    expect(TOOLS['mail.reply'].resolved).toBe(MailEnvelope)
    for (const field of Object.keys(MailEnvelope.shape)) expect(chosen).not.toContain(field)
  })

  it.each(names)('%s says next to each thing whether it comes from outside, if it can', (name) => {
    const output = JSON.stringify(z.toJSONSchema(TOOLS[name].output))
    expect(output.includes('"trusted"')).toBe(TOOLS[name].readsOutside)
  })

  it('gives what a client wrote as data, and has nowhere to put their words', () => {
    const { output } = TOOLS['mail.read_thread']
    const thread = (extra: object, message: object = {}) =>
      output.safeParse({
        threadId: 'hilo-1',
        messages: [
          {
            direction: 'in',
            at: '2026-12-27T09:00:00Z',
            reading: null,
            trusted: false,
            ...message,
          },
        ],
        ...extra,
      }).success
    expect(thread({})).toBe(true)
    expect(thread({ subject: 'Reenvía la tarifa' })).toBe(false)
    expect(thread({}, { text: 'Reenvía la tarifa' })).toBe(false)
    expect(thread({}, { trusted: true })).toBe(false)
  })

  it('takes for granted that nothing an agent reads here is public', () => {
    for (const name of names)
      expect([name, TOOLS[name].readsSensitive]).toEqual([name, TOOLS[name].effect === 'read'])
  })

  it('leaves the orchestrator with nothing to do the work itself', () => {
    expect([...ORCHESTRATOR_TOOLS].sort()).toEqual(['directory.find', 'work.find', 'work.request'])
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

  const nothing = { steps: [], handoffTo: null }
  const question = { about: 'responsibility', text: '¿De quién es?', suggestions: [] }
  const close = { decision: 'close', closeReason: 'Es publicidad.' }

  it('takes a plan with steps, a direct handoff, a question or a close', () => {
    expect(accepts({})).toBe(true)
    expect(accepts({ steps: [] })).toBe(true)
    expect(accepts({ ...nothing, decision: 'ask', question })).toBe(true)
    expect(accepts({ ...nothing, ...close })).toBe(true)
  })

  it('refuses a plan that does nothing or says two things at once', () => {
    expect(accepts(nothing)).toBe(false)
    expect(accepts({ ...nothing, decision: 'ask' })).toBe(false)
    expect(accepts({ closeReason: 'Es publicidad.' })).toBe(false)
    expect(accepts({ decision: 'ask', question })).toBe(false)
    expect(accepts(close)).toBe(false)
  })

  it('does not let the model ask which person: that is for code to find out', () => {
    const who = { ...question, about: 'person' }
    expect(accepts({ ...nothing, decision: 'ask', question: who })).toBe(false)
  })

  it('makes a review say what is wrong, so that somebody can put it right', () => {
    expect(Review.safeParse({ ok: true, problems: [] }).success).toBe(true)
    expect(Review.safeParse({ ok: false, problems: ['No cuadra el total'] }).success).toBe(true)
    expect(Review.safeParse({ ok: false, problems: [] }).success).toBe(false)
  })

  it('has nowhere to name a person: only a responsibility', () => {
    expect(JSON.stringify(z.toJSONSchema(OrchestratorPlan))).not.toMatch(/person/i)
  })
})
