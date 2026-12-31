import { randomUUID } from 'node:crypto'
import type { OfficePlan, PlacedObject, PlanSubject } from '@office/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { agent, agentState } from '../../src/modules/agents/tables.ts'
import { auditLog } from '../../src/modules/audit/tables.ts'
import { department } from '../../src/modules/org/tables.ts'
import { type Browser, createRecord, openTestApp, type TestApp, type TestCompany } from './app.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let test: TestDatabase
let app: TestApp
let company: TestCompany
/** Runs sales. Support is next door and the corridor belongs to nobody. */
let nuria: Awaited<ReturnType<TestCompany['join']>>
beforeAll(async () => {
  test = await createTestDatabase()
  app = await openTestApp(test)
})
async function openCompany() {
  company = await app.company()
  nuria = await company.join('manager', { name: 'Nuria', manages: [company.sales] })
}
afterAll(async () => {
  await app?.close()
  await test?.destroy()
})

const manual = { source: 'manual' as const }
const object = (id: string, x: number, roomId: string | null = null): PlacedObject => ({
  ...manual,
  id,
  piece: 'plant.ficus',
  position: { x, z: 2 },
  rotation: 0,
  elevationMeters: 0,
  color: null,
  roomId,
  ref: null,
})

/** Sales from 0 to 10, support from 10 to 20 and the corridor from 20 on. One thing in each. */
const basePlan = ({ sales, support }: Pick<TestCompany, 'sales' | 'support'>): OfficePlan => ({
  schema: 'office-plan/1',
  tileMeters: 0.5,
  name: 'Oficina',
  floors: [
    {
      id: 'baja',
      name: 'Planta baja',
      level: 0,
      heightMeters: 3,
      rooms: [
        {
          ...manual,
          id: 'sala-ventas',
          name: 'Ventas',
          kind: 'department',
          departmentId: sales,
          rects: [{ x: 0, z: 0, w: 10, d: 10 }],
          floor: 'oak',
        },
        {
          ...manual,
          id: 'sala-soporte',
          name: 'Soporte',
          kind: 'department',
          departmentId: support,
          rects: [{ x: 10, z: 0, w: 10, d: 10 }],
          floor: 'oak',
        },
      ],
      walls: [wall('pared', 10), wall('otra-pared', 20)],
      objects: [
        object('de-ventas', 2, 'sala-ventas'),
        object('de-soporte', 12, 'sala-soporte'),
        object('del-pasillo', 25),
      ],
    },
    {
      id: 'sotano',
      name: 'Sótano',
      level: -1,
      heightMeters: 3,
      rooms: [],
      walls: [],
      objects: [],
    },
  ],
})
const wall = (id: string, x: number) => ({
  ...manual,
  id,
  a: { x, z: 0 },
  b: { x, z: 10 },
  thicknessMeters: 0.1,
  material: 'plaster' as const,
  openings: [],
})

type Edit = (floor: OfficePlan['floors'][number], plan: OfficePlan) => unknown
function edited(plan: OfficePlan, edit: Edit) {
  const copy = structuredClone(plan)
  const [floor] = copy.floors
  if (floor) edit(floor, copy)
  return copy
}
/** What the test changes has to be there: a typo must not turn into an edit that does nothing. */
function pick<T extends { id: string }>(items: T[], id: string): T {
  const found = items.find((item) => item.id === id)
  if (!found) throw new Error(`No hay «${id}» en la planta de prueba`)
  return found
}
const change = <T extends { id: string }>(items: T[], id: string, patch: Partial<T>) =>
  Object.assign(pick(items, id), patch)
const drop = <T extends { id: string }>(items: T[], id: string) =>
  items.splice(items.indexOf(pick(items, id)), 1)
const mine = { position: { x: 3, z: 3 }, roomId: 'sala-ventas' }
const next = { position: { x: 13, z: 3 }, roomId: 'sala-soporte' }
const turnMine: Edit = ({ objects }) => change(objects, 'de-ventas', { rotation: 90 })

const save = (browser: Browser, plan: OfficePlan, baseVersion: number | null) =>
  browser.call('savePlan', { body: { plan, baseVersion, note: null } })
const versions = async () => (await company.owner.browser.call('listPlanVersions')).data.versions

/** A company with its plan already saved. */
async function openOffice() {
  await openCompany()
  const plan = basePlan(company)
  expect((await save(company.owner.browser, plan, null)).status).toBe(200)
  return plan
}

describe('a manager who saves the plan', () => {
  let plan: OfficePlan
  beforeEach(async () => {
    plan = await openOffice()
  })

  it.each<[string, Edit]>([
    ['moves', ({ objects }) => change(objects, 'de-ventas', { position: { x: 7, z: 2 } })],
    ['paints', ({ objects }) => change(objects, 'de-ventas', { color: '#112233' })],
    ['adds', ({ objects }) => objects.push(object('nueva', 4, 'sala-ventas'))],
    ['adds, without saying the room,', ({ objects }) => objects.push(object('nueva', 4))],
    ['takes away', ({ objects }) => drop(objects, 'de-ventas')],
    [
      'lists in another order, and turns,',
      (floor) => {
        floor.objects.reverse()
        turnMine(floor, plan)
      },
    ],
  ])('%s what is in the rooms of their department', async (_what, edit) => {
    const { status, error } = await save(nuria.browser, edited(plan, edit), 1)
    expect(status, error?.message).toBe(200)
    expect(await versions()).toHaveLength(2)
  })

  it('can carry things between two rooms when both departments are theirs', async () => {
    const manages = [company.sales, company.support]
    const both = await company.join('manager', { manages })
    const carried = edited(plan, ({ objects }) => change(objects, 'de-ventas', next))
    expect((await save(both.browser, carried, 1)).status).toBe(200)
  })

  it('leaves it in the audit log of the department where something has changed', async () => {
    await save(nuria.browser, edited(plan, turnMine), 1)
    const log = await test.database.withOrg(company.orgId, (tx) =>
      tx.select().from(auditLog).where(eq(auditLog.action, 'plan.saved')).orderBy(auditLog.at),
    )
    expect(log).toMatchObject([
      { actor: { id: company.owner.userId }, departmentId: null },
      { actor: { id: nuria.userId }, departmentId: company.sales },
    ])
  })

  it('goes back to an old version only if that changes nothing beyond their rooms', async () => {
    const restore = (version: number) =>
      nuria.browser.call('restorePlanVersion', { params: { version } })
    await save(company.owner.browser, edited(plan, turnMine), 1)
    expect((await restore(1)).status, 'solo cambia su mesa').toBe(200)
    const theirs = edited(plan, ({ objects }) => change(objects, 'de-soporte', { rotation: 90 }))
    await save(company.owner.browser, theirs, 3)
    expect((await restore(1)).status, 'cambiaría la sala de soporte').toBe(403)
    expect(await versions()).toHaveLength(4)
  })

  it('has to run some department, and the others do not save at all', async () => {
    for (const role of ['manager', 'employee', 'auditor'] as const) {
      const { browser } = await company.join(role, { worksIn: company.sales })
      expect((await save(browser, plan, 1)).status, role).toBe(403)
      const restored = await browser.call('restorePlanVersion', { params: { version: 1 } })
      expect(restored.status, role).toBe(403)
    }
  })
})

describe('a manager who reaches beyond their rooms', () => {
  let plan: OfficePlan
  // One company for all of them, because none of them changes anything.
  beforeAll(async () => {
    plan = await openOffice()
  })

  it.each<[string, Edit]>([
    ['moves a thing of another room', ({ objects }) => change(objects, 'de-soporte', next)],
    ['paints it', ({ objects }) => change(objects, 'de-soporte', { color: '#112233' })],
    ['takes it from another room', ({ objects }) => change(objects, 'de-soporte', mine)],
    ['puts a thing in another room', ({ objects }) => change(objects, 'de-ventas', next)],
    ['adds one there', ({ objects }) => objects.push(object('nueva', 15, 'sala-soporte'))],
    ['takes one away from there', ({ objects }) => drop(objects, 'de-soporte')],
    ['touches the corridor', ({ objects }) => change(objects, 'del-pasillo', { rotation: 90 })],
    ['leaves something in the corridor', ({ objects }) => objects.push(object('nueva', 30))],
    [
      'says it is in their room and it is not',
      ({ objects }) => objects.push(object('nueva', 15, 'sala-ventas')),
    ],
    [
      'says it is in another room and it is in theirs',
      ({ objects }) => objects.push(object('nueva', 4, 'sala-soporte')),
    ],
    [
      'makes their room bigger',
      ({ rooms }) => change(rooms, 'sala-ventas', { rects: [{ x: 0, z: 0, w: 10, d: 12 }] }),
    ],
    ['renames their room', ({ rooms }) => change(rooms, 'sala-ventas', { name: 'Mi sala' })],
    [
      'keeps the room of another department',
      ({ rooms }) => change(rooms, 'sala-soporte', { departmentId: company.sales }),
    ],
    [
      'adds a room',
      ({ rooms }) => {
        const rects = [{ x: 20, z: 0, w: 10, d: 10 }]
        rooms.push({ ...pick(rooms, 'sala-ventas'), id: 'otra', rects })
      },
    ],
    [
      'takes away a room',
      ({ rooms, objects }) => {
        drop(rooms, 'sala-ventas')
        change(objects, 'de-ventas', { roomId: null })
      },
    ],
    ['moves a wall', ({ walls }) => change(walls, 'pared', { a: { x: 10, z: 1 } })],
    ['takes away a wall', ({ walls }) => drop(walls, 'pared')],
    ['makes the ceiling higher', (floor) => Object.assign(floor, { heightMeters: 4 })],
    ['changes the order of the floors', (_floor, { floors }) => floors.reverse()],
    ['changes the order of the rooms', ({ rooms }) => rooms.reverse()],
    ['changes the order of the walls', ({ walls }) => walls.reverse()],
    [
      'adds a floor',
      (floor, { floors }) =>
        floors.push({ ...floor, id: 'alta', level: 1, rooms: [], walls: [], objects: [] }),
    ],
    ['renames the plan', (_floor, whole) => Object.assign(whole, { name: 'Otra' })],
  ])('is refused when it %s, and nothing is saved', async (_what, edit) => {
    // A change of theirs goes along: what is allowed does not carry in what is not.
    const both = edited(edited(plan, turnMine), edit)
    const { status, error } = await save(nuria.browser, both, 1)
    expect([status, error?.code]).toEqual([403, 'forbidden'])
    expect(await versions()).toHaveLength(1)
  })
})

describe('a manager who seats somebody', () => {
  let plan: OfficePlan
  beforeEach(async () => {
    plan = await openOffice()
  })

  /** A person or an agent of the company who is not on the plan yet. */
  async function newcomer(type: 'person' | 'agent', departmentId: string | null) {
    const { orgId } = company
    if (type === 'person')
      return { type, id: await createRecord(test, orgId, 'Rosa', departmentId) }
    const id = randomUUID()
    await test.database.withOrg(orgId, async (tx) => {
      await tx.insert(agent).values({ id, name: 'Agente', departmentId, color: '#aa5533' })
      await tx.insert(agentState).values({ agentId: id })
    })
    return { type, id }
  }
  const figure = (ref: PlanSubject, x: number, id = 'figura'): PlacedObject => ({
    ...object(id, x, x < 10 ? 'sala-ventas' : 'sala-soporte'),
    piece: ref.type === 'agent' ? 'avatar.agent' : 'avatar.person',
    ref,
  })
  const refused = { status: 403, error: { code: 'forbidden' } }

  it.each(['person', 'agent'] as const)(
    'can bring in a %s of their department, but not of another, wherever it says so',
    async (type) => {
      const [ours, theirs] = [
        await newcomer(type, company.sales),
        await newcomer(type, company.support),
      ]
      const arrives = edited(plan, ({ objects }) => objects.unshift(figure(theirs, 3)))
      const answer = await save(nuria.browser, arrives, 1)
      expect(answer).toMatchObject(refused)
      expect(answer.error?.issues).toMatchObject([
        { path: ['plan', 'floors', 0, 'objects', 0, 'ref'] },
      ])
      const hidden = edited(plan, ({ objects }) => change(objects, 'de-ventas', { ref: theirs }))
      expect(await save(nuria.browser, hidden, 1), 'en una mesa que ya estaba').toMatchObject(
        refused,
      )
      expect(await versions()).toHaveLength(1)

      const welcome = edited(plan, ({ objects }) => objects.push(figure(ours, 3)))
      expect((await save(nuria.browser, welcome, 1)).status).toBe(200)
    },
  )

  it('can bring in whoever has no department, like the orchestrator', async () => {
    const { data } = await nuria.browser.call('getSnapshot')
    const orchestrator = data.agents.find((one) => one.orchestrator)?.agentId ?? ''
    const free = edited(plan, ({ objects }) => {
      objects.push(figure({ type: 'agent', id: orchestrator }, 3))
    })
    expect((await save(nuria.browser, free, 1)).status).toBe(200)
    const rosa = await newcomer('person', null)
    const both = edited(free, ({ objects }) => objects.push(figure(rosa, 5, 'otra')))
    expect((await save(nuria.browser, both, 2)).status).toBe(200)
  })

  it('can bring in those of any department they run', async () => {
    const manages = [company.sales, company.support]
    const both = await company.join('manager', { manages })
    const rosa = await newcomer('person', company.support)
    const seated = edited(plan, ({ objects }) => objects.push(figure(rosa, 3)))
    expect((await save(both.browser, seated, 1)).status).toBe(200)
  })

  it('can move and take away whoever was seated there for them, but not bring them back', async () => {
    const rosa = await newcomer('person', company.support)
    const seated = edited(plan, ({ objects }) => objects.push(figure(rosa, 3)))
    expect((await save(company.owner.browser, seated, 1)).status).toBe(200)
    const moved = edited(plan, ({ objects }) => objects.push(figure(rosa, 6, 'en-otra-silla')))
    expect((await save(nuria.browser, moved, 2)).status).toBe(200)
    expect((await save(nuria.browser, plan, 3)).status).toBe(200)

    expect(await save(nuria.browser, seated, 4)).toMatchObject(refused)
    const params = { version: 2 }
    const restored = await nuria.browser.call('restorePlanVersion', { params })
    expect(restored, 'tampoco recuperando una versión').toMatchObject(refused)
    expect(await versions()).toHaveLength(4)
  })
})

describe('the first plan', () => {
  beforeEach(openCompany)

  it('is for whoever runs the company: there are no rooms of a department yet', async () => {
    const { status, error } = await save(nuria.browser, basePlan(company), null)
    expect([status, error?.code]).toEqual([403, 'forbidden'])
    expect(await versions()).toEqual([])
  })
})

describe('the department of a room', () => {
  beforeEach(openCompany)

  it('has to be one of the company, and it says the same if it is of another', async () => {
    const theirs = await app.company('Otra')
    const said = new Set<string>()
    for (const departmentId of [theirs.sales, randomUUID() as string, 'ventas']) {
      const plan = edited(basePlan(company), ({ rooms }) =>
        change(rooms, 'sala-ventas', { departmentId }),
      )
      const { status, data, error } = await save(company.owner.browser, plan, null)
      expect([status, error?.code], departmentId).toEqual([400, 'invalid'])
      expect(error?.issues?.[0]?.path).toEqual(['plan', 'floors', 0, 'rooms', 0, 'departmentId'])
      said.add(JSON.stringify(data))
    }
    expect(said.size).toBe(1)
  })

  it('is left blank when an old version brings back one that no longer exists', async () => {
    const plan = basePlan(company)
    await save(company.owner.browser, plan, null)
    const without = edited(plan, ({ rooms }) =>
      change(rooms, 'sala-soporte', { departmentId: null }),
    )
    await save(company.owner.browser, without, 1)
    await test.database.withOrg(company.orgId, (tx) =>
      tx.delete(department).where(eq(department.id, company.support)),
    )
    const params = { version: 1 }
    const { status, data } = await company.owner.browser.call('restorePlanVersion', { params })
    expect(status).toBe(200)
    expect(data.note).toContain('1')
    const { data: now } = await company.owner.browser.call('getPlan')
    const rooms = now.current?.plan.floors[0]?.rooms ?? []
    expect(rooms.map((room) => room.departmentId)).toEqual([company.sales, null])
  })
})
