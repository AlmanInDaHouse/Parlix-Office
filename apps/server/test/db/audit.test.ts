import { randomUUID } from 'node:crypto'
import { AuditTopic } from '@office/contracts/api'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { writeAudit } from '../../src/modules/audit/index.ts'
import { openTestApp, type TestApp, type TestCompany } from './app.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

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

type Fields = Partial<Parameters<typeof writeAudit>[1]>
const entry = (label: string, fields: Fields = {}) => ({
  topic: 'work' as const,
  actor: { type: 'system' as const, id: null, label: 'Prueba' },
  action: 'test.note',
  text: `ha dejado ${label}`,
  details: [],
  subject: { type: 'test', id: null, label },
  ...fields,
})
const write = ({ orgId }: TestCompany, ...entries: ReturnType<typeof entry>[]) =>
  test.database.withOrg(orgId, async (tx) => {
    for (const one of entries) await writeAudit(tx, one)
  })
type Query = NonNullable<Parameters<TestCompany['owner']['browser']['call']>[1]>['query']
const read = async ({ browser }: Pick<TestCompany['owner'], 'browser'>, query: Query = {}) => {
  const { status, data, error } = await browser.call('listAudit', { query })
  return {
    status,
    code: error?.code,
    labels: data.entries?.map(({ subject }) => subject.label),
    next: data.nextCursor,
  }
}

describe('reading the log', () => {
  it('brings what was written, in words, from the latest back', async () => {
    const company = await app.company()
    const { owner, sales } = company
    const taskId = randomUUID()
    const agentId = randomUUID()
    const whole = entry('una oferta', {
      topic: 'documents',
      actor: { type: 'agent', id: agentId, label: 'Agente de ventas' },
      details: [{ label: 'Total sin IVA', value: '10,00 €' }],
      subject: { type: 'document', id: randomUUID(), label: 'una oferta' },
      departmentId: sales,
      taskId,
      data: { secret: 'para máquinas' },
      costUsd: 0.0123,
      approvedBy: { type: 'user', id: owner.userId, label: 'Olga Dueña' },
    })
    await write(company, entry('una nota'), whole)

    const { data } = await owner.browser.call('listAudit')
    expect(data.entries.map(({ text }) => text)).toEqual([
      'ha dejado una oferta',
      'ha dejado una nota',
      'ha creado la empresa «Taller Sur»',
    ])
    const { data: _, action: __, ...said } = whole
    expect(data.entries[0]).toEqual({ ...said, id: expect.any(String), at: expect.any(String) })
    expect(data.entries[1]).toMatchObject({ departmentId: null, taskId: null, costUsd: null })
    expect(JSON.stringify(data)).not.toContain('para máquinas')
  })

  it('goes page by page without skipping nor repeating, also what was done at once', async () => {
    const company = await app.company()
    // Several in the same microsecond, and others in the same millisecond but not in the same one.
    await test.database.withOrg(company.orgId, async (tx) => {
      await tx.execute(sql`
        INSERT INTO audit_log (topic, actor, action, text, details, subject, at)
        SELECT 'work', '{"type":"system","id":null,"label":"Prueba"}', 'test.note', 'ha anotado', '[]',
          json_build_object('type', 'test', 'id', null, 'label', 'nota ' || n),
          '2026-03-01T10:00:00.123Z'::timestamptz + (n / 3) * interval '1 microsecond'
        FROM generate_series(1, 25) AS n`)
    })
    const all = (await read(company.owner, { limit: 200 })).labels
    expect(all).toHaveLength(26)

    const paged: (string | undefined)[] = []
    let cursor: string | null | undefined
    do {
      const page = await read(company.owner, { limit: 4, ...(cursor && { cursor }) })
      expect(page.labels?.length).toBeLessThanOrEqual(4)
      paged.push(...(page.labels ?? []))
      cursor = page.next
      // What is written while somebody reads goes before what they are reading.
      await write(company, entry('otra más'))
    } while (cursor)
    expect(paged).toEqual(all)
  })

  it('refuses a page that it never gave', async () => {
    const { owner } = await app.company()
    for (const cursor of ['', 'nada', '1_2', `99999999999999999999_${randomUUID()}`, '%_x']) {
      expect((await read(owner, { cursor })).code, cursor).toBe('invalid')
    }
    const far = `99999999999999999_${randomUUID()}`
    expect((await read(owner, { cursor: far })).status).toBe(200)
  })

  it('looks for a topic, a department, a task, a thing or an agent', async () => {
    const company = await app.company()
    const { owner, sales, support } = company
    const [taskId, documentId, agentId] = [randomUUID(), randomUUID(), randomUUID()]
    await write(
      company,
      entry('de ventas', { departmentId: sales }),
      entry('de soporte', { departmentId: support }),
      entry('de la tarea', { taskId }),
      entry('al documento', {
        subject: { type: 'document', id: documentId, label: 'al documento' },
      }),
      entry('del agente', { actor: { type: 'agent', id: agentId, label: 'Agente' } }),
      entry('de correo', { topic: 'mail', departmentId: sales }),
    )
    const found = async (query: Query) => (await read(owner, query)).labels
    expect(await found({ departmentId: sales })).toEqual(['de correo', 'de ventas'])
    expect(await found({ departmentId: sales, topic: 'work' })).toEqual(['de ventas'])
    expect(await found({ topic: 'mail' })).toEqual(['de correo'])
    expect(await found({ taskId })).toEqual(['de la tarea'])
    expect(await found({ subjectId: documentId })).toEqual(['al documento'])
    expect(await found({ agentId })).toEqual(['del agente'])
    for (const name of ['departmentId', 'taskId', 'subjectId', 'agentId']) {
      expect(await found({ [name]: randomUUID() }), name).toEqual([])
      expect(await found({ [name]: 'no-es-un-uuid' }), name).toEqual([])
    }
    expect((await read(owner, { topic: 'people2' })).status).toBe(400)
  })

  it('never tells what one person has done, nor what has been done to them', async () => {
    const company = await app.company()
    const { owner, sales, join } = company
    const nuria = await join('employee', { name: 'Nuria', worksIn: sales })
    const personId = nuria.personId ?? ''
    await write(
      company,
      entry('por Nuria', { actor: { type: 'user', id: nuria.userId, label: 'Nuria' } }),
      entry('por su ficha', { actor: { type: 'person', id: personId, label: 'Nuria' } }),
      entry('a su cuenta', { subject: { type: 'user', id: nuria.userId, label: 'a su cuenta' } }),
      entry('a su ficha', { subject: { type: 'person', id: personId, label: 'a su ficha' } }),
    )
    for (const id of [nuria.userId, personId]) {
      expect((await read(owner, { agentId: id })).labels).toEqual([])
      expect((await read(owner, { subjectId: id })).labels).toEqual([])
    }
    expect((await read(owner, { userId: nuria.userId })).status, 'ese filtro no existe').toBe(400)
    expect((await read(owner, { personId })).status).toBe(400)
  })

  it('gives a manager what concerns their departments, and tells them of nothing else', async () => {
    const company = await app.company()
    const { owner, sales, support, join } = company
    await write(
      company,
      entry('de ventas', { departmentId: sales }),
      entry('de soporte', { departmentId: support }),
      entry('de nadie'),
    )
    const manager = await join('manager', { manages: [sales] })
    expect(await read(manager)).toMatchObject({ labels: ['de ventas'], next: null })
    expect((await read(manager, { limit: 1 })).next, 'no hay más, aunque lo haya').toBeNull()
    expect((await read(manager, { departmentId: sales })).labels).toEqual(['de ventas'])
    expect((await read(manager, { departmentId: support })).code).toBe('forbidden')

    const auditor = await join('auditor')
    expect((await read(auditor)).labels).toEqual((await read(owner)).labels)
    for (const role of ['employee', 'manager'] as const) {
      expect((await read(await join(role, { worksIn: sales }))).code, role).toBe('forbidden')
    }
  })
})

it('has a topic for each one that the contract knows', async () => {
  const company = await app.company()
  await write(company, ...AuditTopic.options.map((topic) => entry(topic, { topic })))
  const { labels = [] } = await read(company.owner)
  expect(labels.slice(0, -1).toSorted()).toEqual(AuditTopic.options.toSorted())
})
