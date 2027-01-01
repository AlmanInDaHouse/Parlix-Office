import { randomUUID } from 'node:crypto'
import type { OfficePlan } from '@office/contracts'
import type { PersonInput } from '@office/contracts/api'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { lockPeople } from '../../src/modules/people/index.ts'
import { person } from '../../src/modules/people/tables.ts'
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

const remove = (browser: Browser, personId: string) =>
  browser.call('deletePerson', { params: { personId } })
const list = async (browser: Browser) => (await browser.call('listPeople')).data.people ?? []

const schedule = {
  timezone: 'Europe/Madrid',
  days: [{ day: 1, from: '09:00', to: '14:00' }],
}
const channel = { kind: 'mail' as const, value: 'laura@taller-sur.example' }

describe('a record', () => {
  it('is created without an account, changed and deleted', async () => {
    const { owner, sales, support } = await app.company()
    const closing = await createDuty(owner.browser, 'Cierre', sales)
    const made = await createPerson(owner.browser, ' Laura  Benítez ', {
      jobTitle: 'Comercial',
      departmentId: sales,
      responsibilityIds: [closing, closing],
      schedule,
      channel,
    })
    expect(made).toMatchObject({
      status: 200,
      data: {
        name: 'Laura Benítez',
        jobTitle: 'Comercial',
        departmentId: sales,
        responsibilityIds: [closing],
        schedule,
        channel,
        hasAccount: false,
        account: null,
        seat: null,
      },
    })
    expect(await getPerson(owner.browser, made.data.id)).toEqual(made.data)

    const changed = await updatePerson(owner.browser, made.data, {
      name: 'Laura B.',
      jobTitle: '  ',
      departmentId: support,
      responsibilityIds: [],
      schedule: null,
      channel: { kind: 'office', value: '' },
    })
    expect(changed).toMatchObject({
      status: 200,
      data: {
        id: made.data.id,
        name: 'Laura B.',
        jobTitle: null,
        departmentId: support,
        responsibilityIds: [],
        schedule: null,
        channel: { kind: 'office', value: '' },
      },
    })
    expect(await list(owner.browser)).toEqual([changed.data])
    expect((await remove(owner.browser, made.data.id)).data).toEqual({ ok: true })
    expect(await list(owner.browser)).toEqual([])
  })

  it('that does not exist is not found', async () => {
    const { owner } = await app.company()
    const somebody = (await createPerson(owner.browser, 'Laura')).data
    for (const id of [randomUUID(), 'inventada']) {
      for (const answer of [
        await owner.browser.call('getPerson', { params: { personId: id } }),
        await updatePerson(owner.browser, { ...somebody, id }, {}),
        await remove(owner.browser, id),
      ]) {
        expect(answer).toMatchObject({ status: 404, error: { message: 'Esa ficha no existe.' } })
      }
    }
  })

  it('only has departments and responsibilities that exist', async () => {
    const { owner } = await app.company()
    const real = await createDuty(owner.browser, 'Cierre')
    for (const id of [randomUUID(), 'inventado']) {
      expect(await createPerson(owner.browser, 'Laura', { departmentId: id })).toMatchObject({
        status: 400,
        error: { issues: [{ path: ['departmentId'] }] },
      })
      expect(
        await createPerson(owner.browser, 'Laura', { responsibilityIds: [real, id] }),
      ).toMatchObject({ status: 400, error: { issues: [{ path: ['responsibilityIds', 1] }] } })
    }
    expect(await list(owner.browser)).toEqual([])
  })

  it('says where the desk is, and stops saying it when there is none', async () => {
    const { owner } = await app.company()
    const laura = (await createPerson(owner.browser, 'Laura')).data
    const save = (objects: OfficePlan['floors'][number]['objects'], baseVersion: number | null) =>
      owner.browser.call('savePlan', {
        body: { plan: planWith(objects), baseVersion, note: null },
      })
    const desk = {
      source: 'manual' as const,
      id: 'mesa',
      piece: 'desk.straight-160' as const,
      position: { x: 2, z: 2 },
      rotation: 0 as const,
      elevationMeters: 0,
      color: null,
      roomId: 'sala',
      ref: { type: 'person' as const, id: laura.id },
    }
    expect((await save([desk], null)).status).toBe(200)
    const seat = { floorId: 'baja', roomId: 'sala', objectId: 'mesa' }
    expect((await getPerson(owner.browser, laura.id)).seat).toEqual(seat)
    expect((await list(owner.browser))[0]?.seat).toEqual(seat)
    await save([], 1)
    expect((await getPerson(owner.browser, laura.id)).seat).toBeNull()
  })

  it('takes the person off the plan when it is deleted, and the furniture stays', async () => {
    const { orgId, owner } = await app.company()
    const laura = (await createPerson(owner.browser, 'Laura')).data
    const at = (id: string, piece: 'desk.straight-160' | 'avatar.person', x: number) => ({
      source: 'manual' as const,
      id,
      piece,
      position: { x, z: 2 },
      rotation: 0 as const,
      elevationMeters: 0,
      color: null,
      roomId: 'sala',
      ref: { type: 'person' as const, id: laura.id },
    })
    const plan = planWith([at('mesa', 'desk.straight-160', 2)])
    await owner.browser.call('savePlan', { body: { plan, baseVersion: null, note: null } })
    expect((await remove(owner.browser, laura.id)).status).toBe(200)
    const { current } = (await owner.browser.call('getPlan')).data
    expect(current?.info).toMatchObject({ version: 2, note: 'Sale de la planta: Laura' })
    expect(current?.plan.floors[0]?.objects).toMatchObject([{ id: 'mesa', ref: null }])
    const admin = await test.connect('admin')
    const { rows } = await admin.query('SELECT FROM placement WHERE org_id = $1', [orgId])
    expect(rows).toEqual([])
  })

  it('leaves neither in the log nor in the plan what somebody accepted only for the record', async () => {
    const { orgId, owner } = await app.company()
    const accepted = { acknowledgedFindings: true }
    const ana = (await createPerson(owner.browser, 'Ana Ruiz (diabética, enferma)', accepted)).data
    expect(ana.name).toBe('Ana Ruiz (diabética, enferma)')
    const desk = {
      source: 'manual' as const,
      id: 'mesa',
      piece: 'desk.straight-160' as const,
      position: { x: 2, z: 2 },
      rotation: 0 as const,
      elevationMeters: 0,
      color: null,
      roomId: 'sala',
      ref: { type: 'person' as const, id: ana.id },
    }
    await owner.browser.call('savePlan', {
      body: { plan: planWith([desk]), baseVersion: null, note: null },
    })
    await updatePerson(owner.browser, ana, { ...accepted, jobTitle: 'Comercial' })
    expect((await remove(owner.browser, ana.id)).status).toBe(200)

    const { current } = (await owner.browser.call('getPlan')).data
    expect(current?.info.note).toBe('Sale de la planta: Ana Ruiz')
    const log = await peopleLog(test, orgId)
    expect(log.map(({ text }) => text)).toEqual([
      'ha creado la ficha de Ana Ruiz',
      'ha cambiado la ficha de Ana Ruiz',
      'ha borrado la ficha de Ana Ruiz',
    ])
    expect(JSON.stringify(log)).not.toMatch(/diab|enferm/)
  })

  it('goes away and the account stays, with what its role gives and nothing of the record', async () => {
    const { owner, sales, join } = await app.company()
    const laura = await join('employee', { worksIn: sales })
    expect((await laura.browser.call('getSession')).data.grants).not.toEqual([])
    await remove(owner.browser, laura.personId ?? '')
    const { status, data } = await laura.browser.call('getSession')
    expect(status).toBe(200)
    expect(data).toMatchObject({ role: 'employee', personId: null, grants: [] })
  })
})

describe('who can touch a record', () => {
  it('the manager of its department, there and nowhere else', async () => {
    const { owner, sales, support, join } = await app.company()
    const { browser } = await join('manager', { manages: [sales] })
    const [ours, theirs, loose] = [
      (await createPerson(owner.browser, 'Laura', { departmentId: sales })).data,
      (await createPerson(owner.browser, 'Pepe', { departmentId: support })).data,
      (await createPerson(owner.browser, 'Zoe')).data,
    ]
    const before = await list(owner.browser)
    const answers = {
      'crea en otro': await createPerson(browser, 'Uno', { departmentId: support }),
      'crea en ninguno': await createPerson(browser, 'Uno'),
      'cambia la de otro': await updatePerson(browser, theirs, { jobTitle: 'Mío' }),
      'cambia la de nadie': await updatePerson(browser, loose, { jobTitle: 'Mío' }),
      'se trae una': await updatePerson(browser, theirs, { departmentId: sales }),
      'se trae la de nadie': await updatePerson(browser, loose, { departmentId: sales }),
      'se lleva una': await updatePerson(browser, ours, { departmentId: support }),
      'suelta una': await updatePerson(browser, ours, { departmentId: null }),
      'borra la de otro': await remove(browser, theirs.id),
      'borra la de nadie': await remove(browser, loose.id),
    }
    for (const [what, answer] of Object.entries(answers)) {
      expect(answer, what).toMatchObject({ status: 403, error: { code: 'forbidden' } })
    }
    expect(await list(owner.browser)).toEqual(before)

    expect((await updatePerson(browser, ours, { jobTitle: 'Comercial' })).status).toBe(200)
    const added = await createPerson(browser, 'Nueva', { departmentId: sales })
    expect(added.status).toBe(200)
    expect((await remove(browser, added.data.id)).status).toBe(200)
  })

  it('is asked again when it is their turn, after waiting for somebody else', async () => {
    const { orgId, owner, sales, join } = await app.company()
    const nuria = await join('manager', { manages: [sales] })
    const laura = (await createPerson(owner.browser, 'Laura', { departmentId: sales })).data
    const { opened, open } = door()
    // Somebody is half way through another change of the same company.
    const busy = test.database.withOrg(orgId, async (tx) => {
      await lockPeople(tx)
      await opened
    })
    const waiting = Promise.all([
      createPerson(nuria.browser, 'Pepe', { departmentId: sales }),
      updatePerson(nuria.browser, laura, { jobTitle: 'De Nuria' }),
      remove(nuria.browser, laura.id),
    ])
    await untilWaiting(test, 3, waiting)
    await owner.browser.call('updateMember', {
      params: { userId: nuria.userId },
      body: { role: 'employee', managedDepartmentIds: [], personId: null },
    })
    open()
    await busy
    expect((await waiting).map(({ status }) => status)).toEqual([403, 403, 403])
    expect(await list(owner.browser)).toEqual([laura])
  })

  it('whoever runs two departments can move somebody from one to the other', async () => {
    const { owner, sales, support, join } = await app.company()
    const { browser } = await join('manager', { manages: [sales, support] })
    const laura = (await createPerson(owner.browser, 'Laura', { departmentId: sales })).data
    expect((await updatePerson(browser, laura, { departmentId: support })).status).toBe(200)
  })

  it('a manager gives nobody what belongs to another department, and can take it away', async () => {
    const { owner, sales, support, join } = await app.company()
    const { browser } = await join('manager', { manages: [sales] })
    const [ours, theirs, common] = [
      await createDuty(owner.browser, 'Cierre', sales),
      await createDuty(owner.browser, 'Quejas', support),
      await createDuty(owner.browser, 'Riesgos'),
    ]
    const laura = (await createPerson(owner.browser, 'Laura', { departmentId: sales })).data
    // Through a responsibility come the clients of whoever has it.
    for (const id of [theirs, common]) {
      const given = await updatePerson(browser, laura, { responsibilityIds: [ours, id] })
      expect(given).toMatchObject({
        status: 403,
        error: { code: 'forbidden', issues: [{ path: ['responsibilityIds', 1] }] },
      })
      const born = await createPerson(browser, 'Otra', {
        departmentId: sales,
        responsibilityIds: [id],
      })
      expect(born.status).toBe(403)
    }
    expect((await getPerson(owner.browser, laura.id)).responsibilityIds).toEqual([])

    // What she already has is not in the way of changing anything else, nor of being taken away.
    const all = { responsibilityIds: [ours, theirs] }
    const given = (await updatePerson(owner.browser, laura, all)).data
    const kept = await updatePerson(browser, given, { jobTitle: 'Comercial' })
    expect(kept).toMatchObject({ status: 200, data: { responsibilityIds: [ours, theirs] } })
    const taken = await updatePerson(browser, kept.data, { responsibilityIds: [ours] })
    expect(taken).toMatchObject({ status: 200, data: { responsibilityIds: [ours] } })
  })

  it('whoever works there or only looks, nothing, not even their own from here', async () => {
    const { owner, sales, join } = await app.company()
    for (const role of ['employee', 'auditor'] as const) {
      const { browser, personId } = await join(role, { worksIn: sales })
      const own = await getPerson(browser, personId ?? '')
      expect((await updatePerson(browser, own, { jobTitle: 'Jefa' })).status).toBe(403)
      expect((await createPerson(browser, 'Otra', { departmentId: sales })).status).toBe(403)
      expect((await remove(browser, own.id)).status).toBe(403)
    }
    expect(await list(owner.browser)).toHaveLength(2)
  })
})

describe('the account behind a record', () => {
  it('everybody knows whether there is one, and only a few with which mail and what for', async () => {
    const { owner, sales, support, join } = await app.company()
    const laura = await join('employee', { name: 'Laura', worksIn: sales })
    const watchers = {
      'quien lleva las cuentas': [owner, true],
      'ella misma': [laura, true],
      'quien lleva su departamento': [await join('manager', { manages: [sales] }), true],
      'quien lleva otro': [await join('manager', { manages: [support] }), false],
      'quien trabaja a su lado': [await join('employee', { worksIn: sales }), false],
      'quien solo mira': [await join('auditor'), false],
    } as const
    const account = { userId: laura.userId, email: laura.email, role: 'employee' }
    for (const [who, [{ browser }, sees]] of Object.entries(watchers)) {
      const answer = await browser.call('getPerson', { params: { personId: laura.personId ?? '' } })
      expect(answer.data, who).toMatchObject({ hasAccount: true, account: sees ? account : null })
      const people = await browser.call('listPeople')
      expect(
        people.data.people.find(({ id }) => id === laura.personId),
        who,
      ).toEqual(answer.data)
      if (!sees) {
        const text = JSON.stringify([answer.data, people.data])
        expect(text, who).not.toContain(laura.email)
        expect(text, who).not.toContain(laura.userId)
      }
    }
  })
})

describe('a record that somebody left open', () => {
  it('does not undo what somebody else has put right since then', async () => {
    const { owner } = await app.company()
    const old = (await createPerson(owner.browser, 'Laura', { channel })).data
    const right = (await updatePerson(owner.browser, old, { jobTitle: 'Comercial' })).data
    const late = await updatePerson(owner.browser, old, { channel: null })
    expect(late).toMatchObject({ status: 409, error: { code: 'conflict' } })
    expect(late.error?.message).toContain('Laura')
    expect(await getPerson(owner.browser, old.id)).toEqual(right)
  })

  it('is no problem when it says the same: that is not a change', async () => {
    const { orgId, owner } = await app.company()
    const old = (await createPerson(owner.browser, 'Laura', { channel })).data
    const right = (await updatePerson(owner.browser, old, { jobTitle: 'Comercial' })).data
    const same = await updatePerson(owner.browser, old, { jobTitle: 'Comercial' })
    expect(same.data).toEqual(right)
    expect(await peopleLog(test, orgId)).toHaveLength(2)
  })

  it('can be saved although Postgres keeps a finer clock than the one it was given', async () => {
    const { orgId, owner } = await app.company()
    const { id } = (await createPerson(owner.browser, 'Laura')).data
    await test.database.withOrg(orgId, (tx) =>
      tx
        .update(person)
        .set({ updatedAt: sql`'2026-12-30T10:00:00.123987Z'` })
        .where(eq(person.id, id)),
    )
    const open = await getPerson(owner.browser, id)
    expect(open.updatedAt).toBe('2026-12-30T10:00:00.123Z')
    expect((await updatePerson(owner.browser, open, { jobTitle: 'Comercial' })).status).toBe(200)
  })

  it('is noticed also when both changes fall in the same thousandth of a second', async () => {
    const { orgId, owner } = await app.company()
    const { id } = (await createPerson(owner.browser, 'Laura')).data
    // As if the clock had not moved since the last change.
    await test.database.withOrg(orgId, (tx) =>
      tx
        .update(person)
        .set({ updatedAt: sql`clock_timestamp() + interval '1 hour'` })
        .where(eq(person.id, id)),
    )
    const open = await getPerson(owner.browser, id)
    const saved = await updatePerson(owner.browser, open, { jobTitle: 'Comercial' })
    expect(saved.status).toBe(200)
    // Always later than the one before, whatever the clock says: a repeated one would go unnoticed.
    expect(Date.parse(saved.data.updatedAt)).toBeGreaterThan(Date.parse(open.updatedAt))
    expect((await updatePerson(owner.browser, open, { channel })).status).toBe(409)
  })

  it('two at once: one is saved and the other finds out', async () => {
    const { owner } = await app.company()
    const open = (await createPerson(owner.browser, 'Laura')).data
    const answers = await Promise.all([
      updatePerson(owner.browser, open, { jobTitle: 'Comercial' }),
      updatePerson(owner.browser, open, { jobTitle: 'Técnica' }),
    ])
    expect(answers.map(({ status }) => status).toSorted()).toEqual([200, 409])
    const saved = answers.find(({ status }) => status === 200)
    expect(await getPerson(owner.browser, open.id)).toEqual(saved?.data)
  })
})

describe('what a record says', () => {
  it('warns before keeping what does not belong there, in every text it has', async () => {
    const { orgId, owner } = await app.company()
    const delicate: Partial<PersonInput> = {
      jobTitle: 'Comercial, de baja por ansiedad',
      channel: { kind: 'phone', value: '600 000 000, llamar a su marido' },
    }
    const refused = await createPerson(owner.browser, 'Laura (alergias)', delicate)
    expect(refused).toMatchObject({ status: 422, error: { code: 'sensitive_text' } })
    expect(refused.error?.issues?.map(({ path }) => path.join('.'))).toEqual([
      'name',
      'jobTitle',
      'jobTitle',
      'channel.value',
    ])
    for (const { message } of refused.error?.issues ?? []) expect(message).toMatch(/^«.+»: Parece/)
    expect(await list(owner.browser)).toEqual([])

    const accepted = { ...delicate, acknowledgedFindings: true }
    const kept = await createPerson(owner.browser, 'Laura (alergias)', accepted)
    expect(kept).toMatchObject({ status: 200, data: delicate })
    // It says who accepted it and where it is, and nothing of what it says. Not even in what is ours alone.
    const [entry] = await peopleLog(test, orgId)
    expect(entry).toMatchObject({
      text: 'ha creado la ficha de Laura',
      details: [
        { label: 'Departamento', value: 'ninguno' },
        { label: 'Avisos que se han leído y aceptado', value: 'nombre, puesto y canal' },
      ],
    })
    expect(JSON.stringify(entry)).not.toMatch(/alergia|baja|ansiedad|marido|Comercial|600 000/)
  })

  it('is asked about once: whoever is called Casado does not confirm it with every change', async () => {
    const { owner } = await app.company()
    const input = { acknowledgedFindings: true }
    const casado = (await createPerson(owner.browser, 'Luis Casado', input)).data
    const changed = await updatePerson(owner.browser, casado, { jobTitle: 'Técnico' })
    expect(changed.status).toBe(200)
    const again = await updatePerson(owner.browser, changed.data, { name: 'Luis Casado Gil' })
    expect(again).toMatchObject({ status: 422, error: { issues: [{ path: ['name'] }] } })
  })

  it('leaves in the log which fields have changed, and never what they say', async () => {
    const { orgId, owner, sales } = await app.company()
    const laura = (await createPerson(owner.browser, 'Laura', { departmentId: sales })).data
    const closing = await createDuty(owner.browser, 'Cierre', sales)
    const more = { jobTitle: 'Comercial', schedule, channel, responsibilityIds: [closing] }
    await updatePerson(owner.browser, laura, more)
    await remove(owner.browser, laura.id)
    const [, , changed, deleted] = await peopleLog(test, orgId)
    expect(changed).toMatchObject({
      action: 'person.updated',
      text: 'ha cambiado la ficha de Laura',
      details: [{ label: 'Qué ha cambiado', value: 'puesto, responsabilidades, horario y canal' }],
      subject: { type: 'person', id: laura.id, label: 'Laura' },
      departmentId: sales,
    })
    expect(JSON.stringify(changed)).not.toMatch(/Comercial|Cierre|09:00|Madrid|laura@/)
    expect(deleted).toMatchObject({
      action: 'person.deleted',
      text: 'ha borrado la ficha de Laura',
      departmentId: sales,
    })
  })

  it('has a time zone that exists: it is a text that nobody else looks at', async () => {
    const { owner } = await app.company()
    for (const timezone of ['Está de baja', 'Europa/Madrid', '\u200b']) {
      const answer = await createPerson(owner.browser, 'Laura', {
        schedule: { ...schedule, timezone },
      })
      expect(answer).toMatchObject({
        status: 400,
        error: { issues: [{ path: ['schedule', 'timezone'] }] },
      })
    }
  })

  it('has nothing that its owner could not see', async () => {
    const { owner } = await app.company()
    const made = await createPerson(owner.browser, 'Lau\u200bra', {
      jobTitle: 'Comercial\u{e0049}\u{e0067}',
      channel: { kind: 'chat', value: 'laura\u202e\nventas' },
    })
    expect(made.data).toMatchObject({
      name: 'Laura',
      jobTitle: 'Comercial',
      channel: { kind: 'chat', value: 'laura ventas' },
    })
    expect(await createPerson(owner.browser, '\u200b')).toMatchObject({
      status: 400,
      error: { issues: [{ path: ['name'] }] },
    })
  })
})

const planWith = (objects: OfficePlan['floors'][number]['objects']): OfficePlan => ({
  schema: 'office-plan/1',
  tileMeters: 0.5,
  name: 'Oficina',
  floors: [
    {
      id: 'baja',
      name: 'Baja',
      level: 0,
      heightMeters: 3,
      rooms: [
        {
          source: 'manual',
          id: 'sala',
          name: 'Sala',
          kind: 'common',
          departmentId: null,
          rects: [{ x: 0, z: 0, w: 10, d: 10 }],
          floor: 'oak',
        },
      ],
      walls: [],
      objects,
    },
  ],
})
