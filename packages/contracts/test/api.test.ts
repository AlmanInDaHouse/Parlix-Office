import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as z from 'zod'
import {
  Approval,
  ApprovalDecision,
  BudgetStop,
  DepartmentInput,
  type Endpoint,
  endpoints,
  HandoffCard,
  inOrganization,
  MailParty,
  MailThreadCard,
  Question,
  QuestionAnswer,
  Scan,
  StepContextPart,
  streamRoutes,
  TaskStep,
  Usage,
  withheldPart,
} from '../src/api/index.ts'
import { type ContextPart, Room } from '../src/index.ts'

const all = Object.entries(endpoints) as [string, Endpoint][]

describe('the API described in the contracts', () => {
  it('has no two entries with the same method and path', () => {
    const routes = [...all.map(([, route]) => route), ...streamRoutes].map(
      ({ method, path }) => `${method} ${path.replace(/\{\w+\}/g, '{}')}`,
    )
    expect(routes.filter((route, index) => routes.indexOf(route) !== index)).toEqual([])
  })

  it.each(all)('%s declares exactly the parameters of its path', (_name, { path, params }) => {
    const inPath = [...path.matchAll(/\{(\w+)\}/g)].map((match) => match[1])
    const declared = params instanceof z.ZodObject ? Object.keys(params.shape) : []
    expect(declared.sort()).toEqual(inPath.sort())
  })

  it('only opens without a company what has to do with getting into one', () => {
    const whatOpensTo = (who: string) =>
      all.filter(([, { access }]) => access === who).map(([name]) => name)
    expect(whatOpensTo('anyone')).toEqual([
      'requestAccountLink',
      'openAccountLink',
      'choosePassword',
      'signIn',
      'previewInvitation',
    ])
    expect(whatOpensTo('account')).toEqual([
      'signOut',
      'getSession',
      'createOrganization',
      'switchOrganization',
      'acceptInvitation',
    ])
  })

  it.each(all)('%s can be described in OpenAPI', (_name, { params, query, body, response }) => {
    for (const input of [params, query, body]) {
      if (input) expect(() => z.toJSONSchema(input, { io: 'input' })).not.toThrow()
    }
    expect(() => z.toJSONSchema(response)).not.toThrow()
  })

  it('has nowhere to put what a person costs or how much they use the agents (section 12)', () => {
    expect(JSON.stringify(z.toJSONSchema(Usage))).not.toMatch(/person|user|member|employee/i)
  })

  it('has no list to go through what one particular person has done (section 12)', () => {
    const asked = all.flatMap(([name, { query }]) =>
      query instanceof z.ZodObject
        ? Object.keys(query.shape)
            .filter((key) => /person|user|actor|member/i.test(key))
            .map((key) => `${name}?${key}`)
        : [],
    )
    expect(asked).toEqual([])
  })

  it('does not say how long a person took over a step (section 12)', () => {
    const step = {
      id: 's-1',
      index: 3,
      kind: 'handoff',
      status: 'done',
      title: 'x',
      summary: null,
      by: { type: 'person', id: 'p-3', label: 'Laura' },
      costUsd: 0,
      startedAt: null,
      finishedAt: '2026-12-22T16:40:00Z',
      hasContext: false,
    }
    const startedAt = '2026-12-21T09:00:00Z'
    const agent = { type: 'agent', id: 'a-1', label: 'Agente de marketing' }
    expect(TaskStep.safeParse(step).success).toBe(true)
    expect(TaskStep.safeParse({ ...step, startedAt }).success).toBe(false)
    expect(TaskStep.safeParse({ ...step, startedAt, by: agent }).success).toBe(true)
  })

  const asked = '2026-12-21T09:00:00Z'
  const by = { type: 'person', id: 'p-1', label: 'Nuria Campos' }
  const at = '2026-12-21T09:00:03Z'

  it('forgets when a question was asked as soon as somebody answers it', () => {
    const question = {
      id: 'q-1',
      taskId: 't-1',
      agentId: 'a-1',
      about: 'information',
      text: '¿Cuántos metros son?',
      options: [],
      status: 'pending',
      askedAt: asked,
      answer: null,
    }
    const answer = { optionId: null, label: null, text: 'Noventa', by, at }
    const isValid = (change: object) => Question.safeParse({ ...question, ...change }).success
    expect(isValid({})).toBe(true)
    expect(isValid({ askedAt: null })).toBe(false)
    expect(isValid({ status: 'withdrawn' })).toBe(true)
    expect(isValid({ status: 'answered', answer })).toBe(false)
    expect(isValid({ status: 'answered', answer, askedAt: null })).toBe(true)
  })

  const approval = {
    id: 'ap-1',
    status: 'pending',
    agentId: 'a-1',
    agentName: 'Agente de marketing',
    departmentId: null,
    taskId: null,
    taskTitle: null,
    action: {
      schema: 'action/1',
      tool: 'mail.reply',
      args: {},
      resolved: {},
      effect: 'external',
      reason: 'Pide una oferta.',
      dataUsed: [],
    },
    contentHash: 'a'.repeat(64),
    rule: 'autonomy',
    ruleText: 'Este agente pregunta antes de escribir a alguien.',
    requestedAt: asked,
    expiresAt: '2026-12-28T09:00:00Z',
    decided: null,
    outcome: null,
    supersededBy: null,
  }

  it('forgets when an approval was asked for, and until when, as soon as it is decided', () => {
    const decided = { status: 'approved', decided: { by, at, note: null } }
    const isValid = (change: object) => Approval.safeParse({ ...approval, ...change }).success
    expect(isValid({})).toBe(true)
    expect(isValid({ requestedAt: null })).toBe(false)
    expect(isValid(decided)).toBe(false)
    // It lasts for a number of days that everybody knows, so this says the same.
    expect(isValid({ ...decided, requestedAt: null })).toBe(false)
    const over = { ...decided, requestedAt: null, expiresAt: null }
    expect(isValid(over)).toBe(true)

    // That somebody approved it does not say that it has been done.
    const why = 'El agente ya no existe.'
    expect(isValid({ ...over, outcome: { status: 'done', detail: null } })).toBe(true)
    expect(isValid({ ...over, outcome: { status: 'failed', detail: why } })).toBe(true)
    expect(isValid({ ...over, outcome: { status: 'failed', detail: null } })).toBe(false)
    expect(isValid({ ...over, outcome: { status: 'done', detail: why } })).toBe(false)
    expect(isValid({ outcome: { status: 'done', detail: null } })).toBe(false)
    const rejected = { ...over, status: 'rejected' }
    expect(isValid(rejected)).toBe(true)
    expect(isValid({ ...rejected, outcome: { status: 'done', detail: null } })).toBe(false)
  })

  it('does not say when an approval stopped being the one, which is when the next one was asked for', () => {
    const superseded = {
      ...approval,
      status: 'superseded',
      requestedAt: null,
      expiresAt: null,
      decided: { by, at: null, note: null },
      supersededBy: 'ap-2',
    }
    const isValid = (change: object) => Approval.safeParse({ ...superseded, ...change }).success
    expect(isValid({})).toBe(true)
    expect(isValid({ decided: { by, at, note: null } })).toBe(false)
    // Of the rest, when it was says nothing: when they were asked for is not there.
    const last = { status: 'approved', supersededBy: null }
    expect(isValid(last)).toBe(false)
    expect(isValid({ ...last, decided: { by, at, note: null } })).toBe(true)
  })

  it('forgets when a handoff was made as soon as it is answered', () => {
    const card = {
      id: 'h-1',
      status: 'pending',
      taskId: 't-1',
      taskTitle: 'Oferta',
      fromAgentId: 'a-1',
      fromAgentName: 'Orquestador',
      person: { id: 'p-1', name: 'Laura Benítez' },
      responsibility: 'Cierre de ventas',
      handoff: JSON.parse(
        readFileSync(new URL('../examples/handoff.json', import.meta.url), 'utf8'),
      ).valid[0].document,
      correction: null,
      requestedAt: asked,
      resolved: null,
      supersededBy: null,
    }
    const resolved = { status: 'accepted', resolved: { by, at, note: null } }
    const isValid = (change: object) => HandoffCard.safeParse({ ...card, ...change }).success
    expect(isValid({})).toBe(true)
    expect(isValid({ requestedAt: null })).toBe(false)
    expect(isValid(resolved)).toBe(false)
    expect(isValid({ ...resolved, requestedAt: null })).toBe(true)
  })
})

describe('a task that stops for money', () => {
  const stop = { scope: 'task', period: 'task', limitUsd: 0.25, spentUsd: 0.2, neededUsd: 0.1 }
  const isValid = (change: object) => BudgetStop.safeParse({ ...stop, ...change }).success

  it('says which limit it was, and whether more money for the task is enough', () => {
    expect(isValid({})).toBe(true)
    expect(isValid({ scope: 'agent' })).toBe(true)
    expect(isValid({ scope: 'agent', period: 'day' })).toBe(true)
    expect(isValid({ scope: 'day', period: 'day' })).toBe(true)
    expect(isValid({ scope: 'day' })).toBe(false)
    expect(isValid({ period: 'day' })).toBe(false)
  })
})

describe('what a browser opens on its own', () => {
  it.each([
    ['/api/events/stream', '/api/events/stream?organization=o-1'],
    ['/api/events/stream?after=7', '/api/events/stream?after=7&organization=o-1'],
    ['/api/events/stream?organization=o-2', '/api/events/stream?organization=o-1'],
  ])('says in the address which company it is for: %s', (path, address) => {
    expect(inOrganization(path, 'o-1')).toBe(address)
  })
})

describe('what an agent knew, for whoever could not open it by themselves', () => {
  const margins: ContextPart = {
    kind: 'document',
    title: 'Márgenes y descuentos autorizados',
    text: 'Hasta un 12 % sin preguntar.',
    trusted: true,
    sourceId: 'd-7',
  }

  it('says that there was something, and nothing of what it was', () => {
    const seen = withheldPart(margins)
    expect(StepContextPart.safeParse(seen).success).toBe(true)
    expect(seen).toMatchObject({ withheld: true, part: { kind: 'document' } })
    expect(JSON.stringify(seen)).not.toMatch(/Márgenes|12 %|d-7/)
  })

  it('cannot leave the text in by mistake', () => {
    expect(StepContextPart.safeParse({ part: margins, withheld: true }).success).toBe(false)
    expect(StepContextPart.safeParse({ part: margins, withheld: false }).success).toBe(true)
  })
})

describe('what a person decides', () => {
  const contentHash = 'a'.repeat(64)
  const accepts = (decision: object) => ApprovalDecision.safeParse(decision).success

  it('always says exactly what they had in front', () => {
    expect(accepts({ decision: 'approved', contentHash, note: null })).toBe(true)
    expect(accepts({ decision: 'approved', note: null })).toBe(false)
  })

  it('comes with a reason when it is a no, so that the agent can do better', () => {
    expect(accepts({ decision: 'rejected', contentHash, note: 'El tono es muy seco' })).toBe(true)
    for (const note of [null, '', '  '])
      expect(accepts({ decision: 'rejected', contentHash, note })).toBe(false)
  })

  it('is never an empty answer', () => {
    const answers = (answer: object) => QuestionAnswer.safeParse(answer).success
    expect(answers({ optionId: 'r-2', text: null })).toBe(true)
    expect(answers({ optionId: null, text: 'Son 140 m²' })).toBe(true)
    expect(answers({ optionId: null, text: null })).toBe(false)
    expect(answers({ optionId: null, text: ' ' })).toBe(false)
  })
})

describe('a scan of a video', () => {
  const scan = {
    id: 's-1',
    fileName: 'oficina.mp4',
    bytes: 4e9,
    measures: { doorMeters: 0.9, wallMeters: null, ceilingMeters: 2.7 },
    status: 'running',
    stage: { label: 'Situando la cámara', number: 2, of: 5 },
    problem: null,
    canRetry: false,
    videoUntil: '2027-01-03T10:00:00Z',
    createdBy: { type: 'user', id: 'u-1', label: 'Marta' },
    createdAt: '2026-12-27T10:00:00Z',
    acceptedAt: null,
  }
  const fits = (extra: object) => Scan.safeParse({ ...scan, ...extra }).success

  it('says why when it fails, and only then', () => {
    expect(fits({})).toBe(true)
    expect(fits({ status: 'failed', problem: 'Se ve muy movido. Graba otra vez.' })).toBe(true)
    expect(fits({ status: 'failed' })).toBe(false)
    expect(fits({ problem: 'Se ve muy movido. Graba otra vez.' })).toBe(false)
  })
})

describe('the name of a department', () => {
  it('is never longer than what fits in the name of its room', () => {
    const takes = (length: number) => {
      const name = 'x'.repeat(length)
      const department = { name, color: '#112233', description: null }
      return [DepartmentInput.safeParse(department), Room.shape.name.safeParse(name)].map(
        ({ success }) => success,
      )
    }
    expect([takes(80), takes(81)]).toEqual([
      [true, true],
      [false, false],
    ])
  })
})

describe('who writes from outside', () => {
  it.each(['ane@talleres.example', 'MAILER-DAEMON', 'ramon@localhost', 'josé@empresa.example'])(
    '%s fits, however odd the address is',
    (email) => {
      expect(MailParty.safeParse({ name: null, email }).success).toBe(true)
    },
  )

  it('has a thread although whoever reads the address is of no department', () => {
    const thread = {
      id: '00000000-0000-4000-8000-000000000001',
      subject: 'Aire',
      client: { name: null, email: 'ane@talleres.example' },
      departmentIds: [],
      taskId: null,
      messageCount: 1,
      lastMessageAt: '2027-01-02T10:00:00.000Z',
      waitingFor: 'nobody',
    }
    expect(MailThreadCard.safeParse(thread).error).toBeUndefined()
  })
})
