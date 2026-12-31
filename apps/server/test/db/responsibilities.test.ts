import { randomUUID } from 'node:crypto'
import type { ResponsibilityInput } from '@office/contracts/api'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { lockPeople } from '../../src/modules/people/index.ts'
import { openTestApp, type TestApp } from './app.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import {
  type Browser,
  createDuty,
  createPerson,
  getPerson,
  peopleLog,
  updatePerson,
} from './people.ts'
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

const fields = (name: string, rest: Partial<ResponsibilityInput> = {}): ResponsibilityInput => ({
  name,
  description: null,
  departmentId: null,
  ...rest,
})
const create = (browser: Browser, name: string, rest = {}) =>
  browser.call('createResponsibility', { body: fields(name, rest) })
const change = (browser: Browser, responsibilityId: string, name: string, rest = {}) =>
  browser.call('updateResponsibility', {
    params: { responsibilityId },
    body: fields(name, rest),
  })
const remove = (browser: Browser, responsibilityId: string) =>
  browser.call('deleteResponsibility', { params: { responsibilityId } })
const list = async (browser: Browser) =>
  (await browser.call('listResponsibilities')).data.responsibilities ?? []

describe('a responsibility', () => {
  it('is created, changed and deleted, and everybody sees it and who has it', async () => {
    const { owner, sales, join } = await app.company()
    const laura = await join('employee')
    const made = await create(owner.browser, ' Cierre de\nventas ', {
      description: 'Firmar.',
      departmentId: sales,
    })
    expect(made).toMatchObject({
      status: 200,
      data: {
        name: 'Cierre de ventas',
        description: 'Firmar.',
        departmentId: sales,
        personIds: [],
      },
    })
    const { id } = made.data
    const person = (await createPerson(owner.browser, 'Laura', { responsibilityIds: [id] })).data
    expect(await list(laura.browser)).toEqual([{ ...made.data, personIds: [person.id] }])

    const changed = await change(owner.browser, id, 'Cierre')
    expect(changed).toMatchObject({
      status: 200,
      data: { id, name: 'Cierre', description: null, departmentId: null, personIds: [person.id] },
    })
    expect((await remove(owner.browser, id)).data).toEqual({ ok: true })
    expect(await list(laura.browser)).toEqual([])
    expect((await getPerson(owner.browser, person.id)).responsibilityIds).toEqual([])
  })

  it('is not called like another one, whatever the capitals', async () => {
    const { owner } = await app.company()
    await create(owner.browser, 'Cierre')
    const other = await create(owner.browser, 'Visitas')
    for (const answer of [
      await create(owner.browser, 'CIERRE'),
      await change(owner.browser, other.data.id, 'cierre'),
    ]) {
      expect(answer).toMatchObject({ status: 409, error: { code: 'conflict' } })
      expect(answer.error?.message).toContain('«Cierre»')
    }
    expect((await change(owner.browser, other.data.id, 'VISITAS')).data.name).toBe('VISITAS')
  })

  it('that does not exist is not found, and its department has to exist', async () => {
    const { owner } = await app.company()
    for (const id of [randomUUID(), 'inventada']) {
      for (const answer of [
        await change(owner.browser, id, 'Otra'),
        await remove(owner.browser, id),
      ]) {
        expect(answer).toMatchObject({
          status: 404,
          error: { message: 'Esa responsabilidad no existe.' },
        })
      }
      expect(await create(owner.browser, 'Nueva', { departmentId: id })).toMatchObject({
        status: 400,
        error: { issues: [{ path: ['departmentId'] }] },
      })
    }
  })

  it('comes off the records that had it, and whoever had one open finds out', async () => {
    const { owner } = await app.company()
    const [closing, visits] = [
      await createDuty(owner.browser, 'Cierre'),
      await createDuty(owner.browser, 'Visitas'),
    ]
    const both = { responsibilityIds: [closing, visits] }
    const laura = (await createPerson(owner.browser, 'Laura', both)).data
    const rosa = (await createPerson(owner.browser, 'Rosa', { responsibilityIds: [visits] })).data
    await remove(owner.browser, closing)
    const now = await getPerson(owner.browser, laura.id)
    expect(now.responsibilityIds).toEqual([visits])
    expect(Date.parse(now.updatedAt)).toBeGreaterThan(Date.parse(laura.updatedAt))
    expect(await updatePerson(owner.browser, laura, { jobTitle: 'Comercial' })).toMatchObject({
      status: 409,
    })
    expect(await getPerson(owner.browser, rosa.id), 'la otra ficha no se toca').toEqual(rosa)
  })

  it('can be deleted while somebody saves a record that has it: one after the other', async () => {
    const { orgId, owner } = await app.company()
    const closing = await createDuty(owner.browser, 'Cierre')
    const laura = (await createPerson(owner.browser, 'Laura', { responsibilityIds: [closing] }))
      .data
    const { opened, open } = door()
    const busy = test.database.withOrg(orgId, async (tx) => {
      await lockPeople(tx)
      await opened
    })
    const both = Promise.all([
      remove(owner.browser, closing),
      updatePerson(owner.browser, laura, { jobTitle: 'Comercial' }),
    ])
    await untilWaiting(test, 2, both)
    open()
    await busy
    const [deleted, saved] = await both
    expect(deleted.status).toBe(200)
    // Whoever comes second finds what the first one has done: either nothing in the way, or a conflict.
    expect([200, 409]).toContain(saved.status)
    expect((await getPerson(owner.browser, laura.id)).responsibilityIds).toEqual([])
  })
})

describe('who can touch a responsibility', () => {
  it('the manager of its department, there and nowhere else', async () => {
    const { owner, sales, support, join } = await app.company()
    const { browser } = await join('manager', { manages: [sales] })
    const [ours, theirs, common] = [
      await createDuty(owner.browser, 'Cierre', sales),
      await createDuty(owner.browser, 'Quejas', support),
      await createDuty(owner.browser, 'Riesgos'),
    ]
    const before = await list(owner.browser)
    for (const answer of [
      await create(browser, 'Otra', { departmentId: support }),
      await create(browser, 'Otra'),
      await change(browser, theirs, 'Quejas mías', { departmentId: support }),
      await change(browser, common, 'Riesgos míos'),
      await remove(browser, theirs),
      await remove(browser, common),
    ]) {
      expect(answer).toMatchObject({ status: 403, error: { code: 'forbidden' } })
    }
    // Neither bringing one here nor taking ours away.
    for (const answer of [
      await change(browser, theirs, 'Quejas', { departmentId: sales }),
      await change(browser, common, 'Riesgos', { departmentId: sales }),
      await change(browser, ours, 'Cierre', { departmentId: support }),
      await change(browser, ours, 'Cierre'),
    ]) {
      expect(answer.status).toBe(403)
    }
    expect(await list(owner.browser)).toEqual(before)

    expect((await change(browser, ours, 'Cierres', { departmentId: sales })).status).toBe(200)
    const added = await create(browser, 'Ofertas', { departmentId: sales })
    expect(added.status).toBe(200)
    expect((await remove(browser, added.data.id)).status).toBe(200)
  })

  it('is asked again when it is their turn, after waiting for somebody else', async () => {
    const { orgId, owner, sales, join } = await app.company()
    const nuria = await join('manager', { manages: [sales] })
    const closing = await createDuty(owner.browser, 'Cierre', sales)
    const before = await list(owner.browser)
    const { opened, open } = door()
    // Somebody is half way through another change of the same company.
    const busy = test.database.withOrg(orgId, async (tx) => {
      await lockPeople(tx)
      await opened
    })
    const waiting = Promise.all([
      create(nuria.browser, 'Ofertas', { departmentId: sales }),
      change(nuria.browser, closing, 'De Nuria', { departmentId: sales }),
      remove(nuria.browser, closing),
    ])
    await untilWaiting(test, 3, waiting)
    await owner.browser.call('updateMember', {
      params: { userId: nuria.userId },
      body: { role: 'employee', managedDepartmentIds: [], personId: null },
    })
    open()
    await busy
    expect((await waiting).map(({ status }) => status)).toEqual([403, 403, 403])
    expect(await list(owner.browser)).toEqual(before)
  })

  it('whoever works in it or only looks, nothing', async () => {
    const { owner, sales, join } = await app.company()
    const ours = await createDuty(owner.browser, 'Cierre', sales)
    for (const role of ['employee', 'auditor'] as const) {
      const { browser } = await join(role, { worksIn: sales })
      expect((await create(browser, 'Otra', { departmentId: sales })).status).toBe(403)
      expect((await change(browser, ours, 'Otra', { departmentId: sales })).status).toBe(403)
      expect((await remove(browser, ours)).status).toBe(403)
    }
  })
})

describe('what a responsibility says', () => {
  it('warns before keeping what looks like somebody’s life, and says where', async () => {
    const { orgId, owner } = await app.company()
    const delicate = { description: 'La lleva Rosa mientras Laura está de baja.' }
    const refused = await create(owner.browser, 'Cierre', delicate)
    expect(refused).toMatchObject({
      status: 422,
      error: {
        code: 'sensitive_text',
        issues: [{ path: ['description'], message: expect.stringContaining('«de baja»') }],
      },
    })
    expect(await list(owner.browser)).toEqual([])

    const accepted = { ...delicate, acknowledgedFindings: true }
    const made = await create(owner.browser, 'Cierre', accepted)
    expect(made.data.description).toBe(delicate.description)
    // What has not changed has already been read once.
    const { id } = made.data
    expect((await change(owner.browser, id, 'Cierres', delicate)).status).toBe(200)
    const again = await change(owner.browser, id, 'Cierre de quien tiene ansiedad', delicate)
    expect(again.error?.issues).toMatchObject([{ path: ['name'] }])

    const log = await peopleLog(test, orgId)
    expect(log.map(({ details }) => details)).toEqual([
      [
        { label: 'Departamento', value: 'ninguno' },
        { label: 'Avisos que se han leído y aceptado', value: 'descripción' },
      ],
      [{ label: 'Qué ha cambiado', value: 'nombre' }],
    ])
    expect(JSON.stringify(log)).not.toMatch(/baja|Rosa/)
  })

  it('leaves nothing in the log when nothing has changed', async () => {
    const { orgId, owner } = await app.company()
    const id = await createDuty(owner.browser, 'Cierre')
    expect((await change(owner.browser, id, 'Cierre')).status).toBe(200)
    expect(await peopleLog(test, orgId)).toHaveLength(1)
  })
})
