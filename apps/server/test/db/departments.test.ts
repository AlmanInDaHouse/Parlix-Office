import { randomUUID } from 'node:crypto'
import type { OfficePlan } from '@office/contracts'
import { desc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditLog } from '../../src/modules/audit/tables.ts'
import { releaseRooms } from '../../src/modules/office/index.ts'
import { floorPlan } from '../../src/modules/office/tables.ts'
import { department } from '../../src/modules/org/tables.ts'
import { lockPeople } from '../../src/modules/people/index.ts'
import { responsibility } from '../../src/modules/people/tables.ts'
import { addAgent } from './agents.ts'
import { createRecord, openTestApp, type TestApp, type TestCompany } from './app.ts'
import { addDocuments } from './documents.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { door, untilWaiting } from './waiting.ts'

let test: TestDatabase
let app: TestApp
beforeAll(async () => {
  test = await createTestDatabase()
  app = await openTestApp(test)
})
afterAll(async () => {
  await app?.close()
  await test?.destroy()
})

type Browser = TestCompany['owner']['browser']
const fields = (name: string, rest = {}) => ({
  name,
  color: '#336699',
  description: null as string | null,
  ...rest,
})
const create = (browser: Browser, name: string, rest = {}) =>
  browser.call('createDepartment', { body: fields(name, rest) })
const change = (browser: Browser, departmentId: string, name: string, rest = {}) =>
  browser.call('updateDepartment', { params: { departmentId }, body: fields(name, rest) })
const remove = (browser: Browser, departmentId: string) =>
  browser.call('deleteDepartment', { params: { departmentId } })
const list = async (browser: Browser) =>
  (await browser.call('listDepartments')).data.departments ?? []
const names = async (browser: Browser) => (await list(browser)).map(({ name }) => name)

/** Two rooms, one of each department. */
const planOf = ({ sales, support }: Pick<TestCompany, 'sales' | 'support'>): OfficePlan => {
  const room = (id: string, x: number, departmentId: string) => ({
    source: 'manual' as const,
    id,
    name: id,
    kind: 'department' as const,
    departmentId,
    rects: [{ x, z: 0, w: 10, d: 10 }],
    floor: 'oak' as const,
  })
  return {
    schema: 'office-plan/1',
    tileMeters: 0.5,
    name: 'Oficina',
    floors: [
      {
        id: 'baja',
        name: 'Baja',
        level: 0,
        heightMeters: 3,
        rooms: [room('ventas', 0, sales), room('soporte', 10, support)],
        walls: [],
        objects: [],
      },
    ],
  }
}

describe('a department', () => {
  it('is created, changed and deleted, and everybody in the company sees it', async () => {
    const { orgId, owner, join } = await app.company()
    const laura = await join('employee')
    const made = await create(owner.browser, '  Compras ', { description: ' Proveedores. ' })
    expect(made).toMatchObject({
      status: 200,
      data: {
        name: 'Compras',
        color: '#336699',
        description: 'Proveedores.',
        managers: [],
        peopleCount: 0,
        agentCount: 0,
      },
    })
    const { id } = made.data
    expect(await names(laura.browser)).toEqual(['Compras', 'Soporte', 'Ventas'])

    const changed = await change(owner.browser, id, 'Compras y almacén', { color: '#112233' })
    expect(changed).toMatchObject({
      status: 200,
      data: { id, name: 'Compras y almacén', color: '#112233', description: null },
    })
    expect((await remove(owner.browser, id)).data).toEqual({ ok: true })
    expect(await names(laura.browser)).toEqual(['Soporte', 'Ventas'])

    const rows = await test.database.withOrg(orgId, (tx) =>
      tx.select().from(auditLog).where(eq(auditLog.topic, 'people')).orderBy(auditLog.at),
    )
    expect(rows.map(({ departmentId }) => departmentId)).toEqual([id, id, id])
  })

  it('leaves its description out of the log: nobody could ever take it away from there', async () => {
    const { orgId, owner } = await app.company()
    const { id } = (await create(owner.browser, 'Compras', { description: 'Marta está de baja.' }))
      .data
    await change(owner.browser, id, 'Compras', { description: 'Marta vuelve en mayo.' })
    const log = await test.database.withOrg(orgId, (tx) =>
      tx.select().from(auditLog).where(eq(auditLog.topic, 'people')),
    )
    expect(log).toHaveLength(2)
    expect(JSON.stringify(log)).not.toContain('Marta')
  })

  it('says who runs it and how many people and agents it has', async () => {
    const { orgId, owner, sales, support, join } = await app.company()
    const nuria = await join('manager', { name: 'Nuria', manages: [sales, support] })
    const angel = await join('manager', { name: 'Ángel', manages: [sales], worksIn: sales })
    await createRecord(test, orgId, 'Rosa', sales)
    await test.database.withOrg(orgId, (tx) => addAgent(tx, { departmentId: support }))
    const all = await list(owner.browser)
    expect(all.find(({ id }) => id === sales)).toMatchObject({
      managers: [
        { userId: angel.userId, name: 'Ángel' },
        { userId: nuria.userId, name: 'Nuria' },
      ],
      peopleCount: 2,
      agentCount: 0,
    })
    expect(all.find(({ id }) => id === support)).toMatchObject({
      managers: [{ userId: nuria.userId, name: 'Nuria' }],
      peopleCount: 0,
      agentCount: 1,
    })
    const changed = await change(nuria.browser, sales, 'Ventas')
    expect(changed.data).toEqual(
      all.find(({ id }) => id === sales) && {
        ...all.find(({ id }) => id === sales),
        color: '#336699',
      },
    )
  })

  it('is not called like another one, whatever the capitals', async () => {
    const { owner, sales, support } = await app.company()
    for (const answer of [
      await create(owner.browser, 'VENTAS'),
      await change(owner.browser, support, 'ventas'),
    ]) {
      expect(answer).toMatchObject({ status: 409, error: { code: 'conflict' } })
      expect(answer.error?.message).toContain('«Ventas»')
    }
    // Its own name is not in its way.
    expect((await change(owner.browser, sales, 'VENTAS')).data.name).toBe('VENTAS')
  })

  it('keeps nothing that cannot be seen, because agents read it too', async () => {
    const { owner } = await app.company()
    const made = await create(owner.browser, 'Com\u200bpras\u{e0041}', {
      description: 'Una\nlínea\u202e',
    })
    expect(made.data).toMatchObject({ name: 'Compras', description: 'Una línea' })
    const empty = await create(owner.browser, '\u200b')
    expect(empty).toMatchObject({ status: 400, error: { issues: [{ path: ['name'] }] } })
  })

  it('that does not exist is not found', async () => {
    const { owner } = await app.company()
    for (const id of [randomUUID(), 'inventado']) {
      for (const answer of [
        await change(owner.browser, id, 'Otra cosa'),
        await remove(owner.browser, id),
      ]) {
        expect(answer).toMatchObject({
          status: 404,
          error: { message: 'Ese departamento no existe.' },
        })
      }
    }
  })
})

describe('who can touch a department', () => {
  it('its manager changes it, and neither another one nor creates nor deletes any', async () => {
    const { sales, support, join, owner } = await app.company()
    const nuria = await join('manager', { manages: [sales] })
    expect((await change(nuria.browser, sales, 'Ventas y ofertas')).status).toBe(200)
    for (const answer of [
      await change(nuria.browser, support, 'Mío'),
      await create(nuria.browser, 'Otro mío'),
      await remove(nuria.browser, support),
      await remove(nuria.browser, sales),
    ]) {
      expect(answer).toMatchObject({ status: 403, error: { code: 'forbidden' } })
    }
    expect(await names(owner.browser)).toEqual(['Soporte', 'Ventas y ofertas'])
  })

  it('whoever works in it or only looks, nothing', async () => {
    const { sales, join } = await app.company()
    for (const role of ['employee', 'auditor'] as const) {
      const { browser } = await join(role, { worksIn: sales })
      expect((await change(browser, sales, 'Otro')).status).toBe(403)
      expect((await create(browser, 'Nuevo')).status).toBe(403)
      expect((await remove(browser, sales)).status).toBe(403)
    }
  })

  it('is asked again when it is their turn, after waiting for somebody else', async () => {
    const { orgId, sales, owner, join } = await app.company()
    const nuria = await join('manager', { manages: [sales] })
    const { opened, open } = door()
    // Somebody is half way through another change of the same company.
    const busy = test.database.withOrg(orgId, async (tx) => {
      await lockPeople(tx)
      await opened
    })
    const waiting = change(nuria.browser, sales, 'De Nuria')
    await untilWaiting(test, 1, waiting)
    await owner.browser.call('updateMember', {
      params: { userId: nuria.userId },
      body: { role: 'employee', managedDepartmentIds: [], personId: null },
    })
    open()
    await busy
    expect((await waiting).status).toBe(403)
    expect(await names(owner.browser)).toEqual(['Soporte', 'Ventas'])
  })
})

describe('a department that is not empty', () => {
  it('is not deleted, and says who is left', async () => {
    const { orgId, owner, sales } = await app.company()
    await createRecord(test, orgId, 'Zoe Ruiz', sales)
    await createRecord(test, orgId, 'Ángel Soto', sales)
    await test.database.withOrg(orgId, async (tx) => {
      await addAgent(tx, { name: 'Agente de ventas', departmentId: sales })
      await tx.insert(responsibility).values({ name: 'Cierre de ventas', departmentId: sales })
    })
    const answer = await remove(owner.browser, sales)
    expect(answer).toMatchObject({ status: 409, error: { code: 'conflict' } })
    expect(answer.error?.message).toBe(
      '«Ventas» no se puede borrar mientras le quede algo. Personas: Ángel Soto y Zoe Ruiz. Agentes: «Agente de ventas». Responsabilidades: «Cierre de ventas». Cámbialos antes de departamento, o bórralos.',
    )
    expect(await names(owner.browser)).toContain('Ventas')
  })

  it('names a few and counts the rest, so that somebody can read it', async () => {
    const { orgId, owner, sales } = await app.company()
    for (let i = 10; i < 25; i++) await createRecord(test, orgId, `Persona ${i}`, sales)
    const { error } = await remove(owner.browser, sales)
    expect(error?.message).toContain(
      'Persona 10, Persona 11, Persona 12, Persona 13, Persona 14 y otras 10',
    )
  })

  it('nor with documents, which would be left for everybody to read', async () => {
    const { orgId, owner, sales } = await app.company()
    await test.database.withOrg(orgId, (tx) =>
      addDocuments(tx, [{ title: 'Márgenes', departmentId: sales }]),
    )
    const answer = await remove(owner.browser, sales)
    expect(answer).toMatchObject({ status: 409, error: { code: 'conflict' } })
    expect(answer.error?.message).toMatch(/«Ventas».*documentos/)
    expect(await names(owner.browser)).toContain('Ventas')
  })

  it('nor when somebody arrives while it is being deleted', async () => {
    const { orgId, owner, sales } = await app.company()
    const { opened, open } = door()
    const arriving = test.database.withOrg(orgId, async (tx) => {
      await addAgent(tx, { departmentId: sales })
      await opened
    })
    const deleting = remove(owner.browser, sales)
    await untilWaiting(test, 1, deleting)
    open()
    await arriving
    expect(await deleting).toMatchObject({ status: 409, error: { code: 'conflict' } })
    expect(await names(owner.browser)).toContain('Ventas')
  })
})

describe('the rooms of a department that is deleted', () => {
  it('stay in the plan without an owner, and the plan can go on being saved', async () => {
    const company = await app.company()
    const { orgId, owner, sales, support } = company
    const save = (plan: OfficePlan, baseVersion: number | null) =>
      owner.browser.call('savePlan', { body: { plan, baseVersion, note: null } })
    expect((await save(planOf(company), null)).status).toBe(200)
    expect((await remove(owner.browser, sales)).status).toBe(200)

    const { current } = (await owner.browser.call('getPlan')).data
    if (!current) throw new Error('No hay planta')
    expect(current.info).toMatchObject({ version: 2, note: expect.stringContaining('«Ventas»') })
    expect(current.plan.floors[0]?.rooms.map(({ departmentId }) => departmentId)).toEqual([
      null,
      support,
    ])
    expect((await save({ ...current.plan, name: 'Otra' }, 2)).status).toBe(200)
    // The version of then is not touched: it is what there was.
    const [first] = await test.database.withOrg(orgId, (tx) =>
      tx.select().from(floorPlan).orderBy(floorPlan.version).limit(1),
    )
    expect(first?.plan.floors[0]?.rooms[0]?.departmentId).toBe(sales)
  })

  it('leave no trace when in the end it is not deleted', async () => {
    const company = await app.company()
    const { orgId, owner, sales } = company
    await owner.browser.call('savePlan', {
      body: { plan: planOf(company), baseVersion: null, note: null },
    })
    await test.database.withOrg(orgId, (tx) => addDocuments(tx, [{ departmentId: sales }]))
    expect((await remove(owner.browser, sales)).status).toBe(409)
    const [last] = await test.database.withOrg(orgId, (tx) =>
      tx.select().from(floorPlan).orderBy(desc(floorPlan.version)).limit(1),
    )
    expect(last?.version).toBe(1)
  })

  it('are not saved by whoever was drawing them meanwhile', async () => {
    const company = await app.company()
    const { orgId, owner, sales } = company
    const { opened, open } = door()
    const deleting = test.database.withOrg(orgId, async (tx) => {
      await releaseRooms(
        tx,
        { id: sales, name: 'Ventas' },
        {
          type: 'system',
          id: null,
          label: 'Prueba',
        },
      )
      await tx.delete(department).where(eq(department.id, sales))
      await opened
    })
    const saving = owner.browser.call('savePlan', {
      body: { plan: planOf(company), baseVersion: null, note: null },
    })
    await untilWaiting(test, 1, saving)
    open()
    await deleting
    expect(await saving).toMatchObject({ status: 400, error: { code: 'invalid' } })
  })
})
