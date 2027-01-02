import type { DataUsed, ToolName } from '@office/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { addToContext } from '../../src/modules/agents/index.ts'
import { agent, agentGrant, stepContext } from '../../src/modules/agents/tables.ts'
import { action } from '../../src/modules/approvals/tables.ts'
import { holdTask } from '../../src/modules/work/steps.ts'
import { task, taskStep } from '../../src/modules/work/tables.ts'
import { useTool } from '../../src/modules/work/tools.ts'
import { openMemoryStorage } from '../../src/ports/storage.ts'
import { openFakeReply, reply } from './actions.ts'
import { type AgentCompany, agentCompany, setLimits } from './agents.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { addStep, addTask, eventsOf } from './work.ts'

// The gate where tools are used: with the limits of the company as they are right now, and what the agent
// really had in front (spec 301).

let test: TestDatabase
let us: AgentCompany
const { world, outside } = openFakeReply()
const storage = openMemoryStorage()

beforeAll(async () => {
  test = await createTestDatabase()
  us = await agentCompany(test)
})
beforeEach(async () => {
  world.isNew = true
  world.beforePreparing = async () => {}
  await give('mail.reply', 'documents.search', 'work.request')
  await autonomy('supervised')
  await us.inCompany((tx) => setLimits(tx, { forbiddenTools: [] }))
})
afterAll(() => test?.destroy())

const give = (...tools: ToolName[]) =>
  us.inCompany(async (tx) => {
    await tx.delete(agentGrant).where(eq(agentGrant.agentId, us.seller))
    await tx.insert(agentGrant).values(tools.map((tool) => ({ agentId: us.seller, tool })))
  })
const autonomy = (level: typeof agent.$inferInsert.autonomy) =>
  us.inCompany((tx) => tx.update(agent).set({ autonomy: level }).where(eq(agent.id, us.seller)))

const data = (fields: Partial<DataUsed> = {}): DataUsed => ({
  kind: 'document',
  id: 'tarifa',
  label: 'Tarifa',
  sensitivity: 'internal',
  trusted: true,
  ...fields,
})

/** A turn of the seller, with these data in front. */
async function turn(...dataUsed: DataUsed[]) {
  return us.inCompany(async (tx) => {
    const taskId = await addTask(tx)
    const stepId = await addStep(tx, { taskId, agentId: us.seller, status: 'started' })
    const given = { stepId, agentId: us.seller, agentName: 'Agente de ventas' }
    await tx.insert(stepContext).values({ ...given, model: 'prueba', tools: [] })
    await put(tx, stepId, dataUsed)
    return { taskId, stepId }
  })
}
const put = (
  tx: Parameters<typeof addToContext>[0],
  stepId: string,
  dataUsed: DataUsed[],
  trusted = true,
) =>
  addToContext(tx, stepId, [
    { part: { kind: 'previous', title: 'Antes', text: 'Algo', trusted, sourceId: null }, dataUsed },
  ])

/** What the agent gets back: what the tool gives, or why not. */
const use = async (
  tool: string,
  input: unknown,
  { taskId, stepId }: Awaited<ReturnType<typeof turn>>,
) =>
  us.inCompany(async (tx) => {
    const held = await holdTask(tx, eq(task.id, taskId))
    const step = held?.steps.find(({ id }) => id === stepId)
    if (!held || !step) throw new Error('No hay turno')
    const call = { callId: 'c', tool: tool as ToolName, input: input as never }
    const { result } = await useTool(tx, { held, step, storage, outside }, call)
    return 'output' in result ? (result.output as Record<string, unknown>) : result.refused
  })
const actionsOf = ({ stepId }: { stepId: string }) =>
  us.inCompany((tx) => tx.select().from(action).where(eq(action.stepId, stepId)))

const search = { query: 'precio de una máquina' }

/** One of each kind of what is there and nobody sees. */
const UNSEEN = {
  'espacio de ancho cero': '\u200B',
  'giro de la dirección': '\u202E',
  'unión de grafemas': '\u034F',
  'relleno hangul': '\u3164',
  'relleno hangul de media anchura': '\uFFA0',
  'vocal hangul vacía': '\u1160',
  'selector mongol': '\u180B',
  'selector de variación': '\uFE0F',
  'selector de variación, de los otros': '\u{E0100}',
  'salto de línea': '\u2028',
  'salto de párrafo': '\u2029',
}

describe('what stays inside', () => {
  it('goes by what the agent is allowed to use now, and not when its turn began', async () => {
    const now = await turn()
    expect(await use('documents.search', search, now)).toMatchObject({ hits: [] })
    await give('mail.reply')
    expect(await use('documents.search', search, now)).toContain('Ya no tienes permiso')
    await give('documents.search')
    await us.inCompany((tx) => setLimits(tx, { forbiddenTools: ['documents.search'] }))
    expect(await use('documents.search', search, now)).toContain('nadie puede usar')
  })

  it('can be looked up by one that is blocked, and nothing else', async () => {
    await autonomy('blocked')
    const now = await turn()
    expect(await use('documents.search', search, now)).toMatchObject({ hits: [] })
    expect(await use('work.request', { text: 'Algo' }, now)).toContain('Estás bloqueado')
    expect(await use('mail.reply', reply(), now)).toContain('Estás bloqueado')
    expect(await actionsOf(now)).toEqual([])
  })

  it('does not exist when it is not in the list, whatever somebody has given the agent', async () => {
    const now = await turn()
    await us.inCompany((tx) =>
      tx.insert(agentGrant).values({ agentId: us.seller, tool: 'borrar.todo' as ToolName }),
    )
    for (const name of ['borrar.todo', 'mail__reply', 'toString', '__proto__', '']) {
      expect(await use(name, {}, now), name).toContain('ninguna herramienta que se llame así')
    }
  })

  it('is not done with something else than what it asks for', async () => {
    const now = await turn()
    expect(await use('documents.search', { query: 7 }, now)).toContain('No es lo que pide')
    expect(await use('documents.search', { ...search, all: true }, now)).toContain(
      'No es lo que pide',
    )
  })
})

describe('what reaches outside', () => {
  it('is only proposed, and waits for whoever the gate says', async () => {
    const now = await turn(data())
    expect(await use('mail.reply', reply(), now)).toEqual({
      status: 'waiting_approval',
      detail: 'Solo se hará si una persona lo aprueba.',
    })
    const [row, ...others] = await actionsOf(now)
    expect(others).toEqual([])
    expect(row).toMatchObject({
      ...now,
      agentId: us.seller,
      agentName: 'Agente de ventas',
      departmentId: us.sales,
      tool: 'mail.reply',
      effect: 'external',
      // The reason is of the agent, and not part of what will be done.
      args: { threadId: 'hilo-ines', body: 'Hola, Inés.' },
      resolved: world.envelope,
      reason: 'Falta un dato, y se lo pregunto.',
      dataUsed: [data()],
      recipient: 'ines@cliente.example',
      rule: 'rule_of_two',
      status: 'pending',
      outcome: null,
      decidedBy: null,
    })
    const week = (row?.expiresAt.getTime() ?? 0) - (row?.requestedAt.getTime() ?? 0)
    expect(Math.round(week / 86_400_000)).toBe(7)
    const asked = (await eventsOf(test.database, us.orgId)).filter(
      ({ type }) => type === 'approval.requested',
    )
    expect(asked).toMatchObject([
      {
        actor: { type: 'agent', id: us.seller, label: 'Agente de ventas' },
        target: { type: 'agent', id: us.seller },
        taskId: now.taskId,
        data: { approvalId: row?.id, tool: 'mail.reply', effect: 'external' },
      },
    ])
    const admin = await test.connect('admin')
    expect((await admin.query('SELECT FROM outbox')).rowCount).toBe(0)
    const { rows } = await admin.query('SELECT name FROM flow WHERE id = $1', [row?.id])
    expect(rows).toEqual([{ name: 'approvals.action' }])
  })

  it('asks by autonomy, by who it is for or by the rule of two, and by nothing when none of them does', async () => {
    const ruleWith = async (...dataUsed: DataUsed[]) => {
      const now = await turn(...dataUsed)
      const answer = await use('mail.reply', reply(), now)
      const [row] = await actionsOf(now)
      return [(answer as { status: string }).status, row?.status, row?.rule]
    }
    const open = data({ sensitivity: 'public' })
    expect(await ruleWith(open)).toEqual(['waiting_approval', 'pending', 'autonomy'])
    await autonomy('semiautonomous')
    expect(await ruleWith(open)).toEqual(['waiting_approval', 'pending', 'new_recipient'])
    world.isNew = false
    expect(await ruleWith(open)).toEqual(['queued', 'allowed', null])
    await autonomy('autonomous')
    world.isNew = true
    expect(await ruleWith(open)).toEqual(['queued', 'allowed', null])
    // Whoever answers a client has read them, and here it also had something of the company in front.
    expect(await ruleWith(data())).toEqual(['waiting_approval', 'pending', 'rule_of_two'])
    // What that same client wrote is no secret for them, and what another one wrote is.
    const mail = { kind: 'mail', sensitivity: 'sensitive', trusted: false } as const
    expect(await ruleWith(data({ ...mail, id: 'hilo-ines' }))).toEqual(['queued', 'allowed', null])
    expect((await ruleWith(data({ ...mail, id: 'hilo-ramon' })))[2]).toBe('rule_of_two')
  })

  it('counts what comes from outside without saying from where', async () => {
    await autonomy('autonomous')
    const now = await turn()
    await us.inCompany((tx) => put(tx, now.stepId, [], false))
    expect(await use('mail.reply', reply(), now)).toMatchObject({ status: 'waiting_approval' })
    const [row] = await actionsOf(now)
    expect(row).toMatchObject({
      rule: 'rule_of_two',
      dataUsed: [{ id: now.taskId, trusted: false }],
    })
  })

  it('tells whoever may not use it nothing about what there is', async () => {
    await give('documents.search')
    let isPrepared = false
    world.beforePreparing = async () => {
      isPrepared = true
    }
    expect(await use('mail.reply', reply(), await turn())).toContain('Ya no tienes permiso')
    expect(isPrepared).toBe(false)
  })

  it('asked for twice with the same words in the same turn, is the same one', async () => {
    const now = await turn()
    await use('mail.reply', reply('Hola'), now)
    await use('mail.reply', reply('Hola', { reason: 'Por otra cosa' }), now)
    expect(await actionsOf(now)).toHaveLength(1)
  })

  it.each([
    ['somebody had to approve it', 'supervised', 'pending'],
    ['nobody had to', 'autonomous', 'allowed'],
  ] as const)(
    'asked for with a comma of difference, takes the place of the first one: %s',
    async (_who, level, status) => {
      await autonomy(level)
      const now = await turn()
      await use('mail.reply', reply('Hola'), now)
      expect(await use('mail.reply', reply('Hola,'), now)).toMatchObject({
        detail: expect.stringContaining('Ocupa el lugar'),
      })
      const all = await actionsOf(now)
      const [first, second] = ['Hola', 'Hola,'].map((body) =>
        all.find(({ args }) => args.body === body),
      )
      expect(all).toHaveLength(2)
      expect(first).toMatchObject({ status: 'superseded', supersededBy: second?.id })
      expect(second).toMatchObject({ status })
    },
  )

  it('asked for again once somebody has approved it, stays as they approved it', async () => {
    const now = await turn()
    await use('mail.reply', reply('Hola'), now)
    const by = { type: 'user', id: 'u-1', label: 'Marta' } as const
    await us.inCompany((tx) =>
      tx
        .update(action)
        .set({ status: 'approved', decidedBy: by, decidedAt: new Date() })
        .where(eq(action.stepId, now.stepId)),
    )
    // Nobody has carried it out yet: its agent may be stopped.
    const answer = await use('mail.reply', reply('Hola,'), now)
    expect(answer).toContain('Una persona ya ha decidido')
    expect(await actionsOf(now)).toMatchObject([{ status: 'approved', args: { body: 'Hola' } }])
  })

  it('asked for somebody else, has nothing to do with the first one', async () => {
    const now = await turn()
    world.writers.set('hilo-luis', 'luis@cliente.example')
    await use('mail.reply', reply('Hola'), now)
    await use('mail.reply', reply('Hola', { threadId: 'hilo-luis' }), now)
    expect((await actionsOf(now)).map(({ status }) => status)).toEqual(['pending', 'pending'])
  })

  it('has nothing that whoever approves it could not see', async () => {
    const now = await turn()
    await use('mail.reply', reply('Hola\u200b, In\u202e\u0000és'), now)
    const [row] = await actionsOf(now)
    expect(row?.args.body).toBe('Hola, Inés')
    expect(await use('mail.reply', reply('\u200b'), now)).toContain('No es lo que pide')
    // In what code adds it is not taken away: an address without it may be that of somebody else.
    const before = { ...world.envelope }
    for (const [what, char] of Object.entries(UNSEEN)) {
      for (const field of ['to', 'from', 'signature'] as const) {
        world.envelope[field] = before[field].replace('a', `a${char}`)
        const answer = await use('mail.reply', reply('Otra'), now)
        expect(answer, `${what} en ${field}`).toContain('La herramienta ha fallado')
        world.envelope[field] = before[field]
      }
    }
    expect(await actionsOf(now)).toHaveLength(1)
  })

  it('shows the subject that the client will read, without what they could not see', async () => {
    const before = world.envelope.subject
    world.envelope.subject = `Re: Aire${Object.values(UNSEEN).join('')}para todos ❤\uFE0F`
    const now = await turn()
    await use('mail.reply', reply(), now)
    world.envelope.subject = before
    expect((await actionsOf(now))[0]?.resolved.subject).toBe('Re: Aire para todos ❤')
  })

  it.each([
    ['cannot be prepared', () => Promise.reject(new TypeError('no se puede mirar'))],
    [
      'breaks a query',
      () => us.inCompany((tx) => tx.execute('SELECT 1/0' as never)).then(() => {}),
    ],
  ])('is not done when it %s', async (_why, problem) => {
    await autonomy('autonomous')
    world.beforePreparing = problem
    const now = await turn()
    expect(await use('mail.reply', reply(), now)).toContain('La herramienta ha fallado')
    expect(await actionsOf(now)).toEqual([])
  })

  it('is not done with an envelope that is not one', async () => {
    const { to } = world.envelope
    world.envelope.to = ''
    const now = await turn()
    expect(await use('mail.reply', reply(), now)).toContain('La herramienta ha fallado')
    world.envelope.to = to
    expect(await actionsOf(now)).toEqual([])
  })
})

it('says no when it cannot find out how far the agent may go', async () => {
  const now = await turn()
  const admin = await test.connect('admin')
  await admin.query('ALTER TABLE agent_grant RENAME TO lost_grant')
  try {
    expect(await use('mail.reply', reply(), now)).toContain('La herramienta ha fallado')
    expect(await use('documents.search', search, now)).toContain('La herramienta ha fallado')
  } finally {
    await admin.query('ALTER TABLE lost_grant RENAME TO agent_grant')
  }
  expect(await actionsOf(now)).toEqual([])
  // And the turn goes on: what the tool could not do undoes nothing else.
  const [step] = await us.inCompany((tx) =>
    tx.select().from(taskStep).where(eq(taskStep.id, now.stepId)),
  )
  expect(step?.status).toBe('started')
})
