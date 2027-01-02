import { randomUUID } from 'node:crypto'
import {
  DOCUMENT_MAX_BYTES,
  DOCUMENT_ORIGINAL_PATH,
  type DocumentInput,
  type DocumentUpload,
} from '@office/contracts/api'
import { desc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { auditLog } from '../../src/modules/audit/tables.ts'
import { keepFile } from '../../src/modules/knowledge/documents.ts'
import { readDocument, searchDocuments } from '../../src/modules/knowledge/index.ts'
import { document } from '../../src/modules/knowledge/tables.ts'
import { openMemoryStorage } from '../../src/ports/storage.ts'
import { writePdf } from '../pdf.ts'
import { type Browser, openTestApp, type TestApp, type TestCompany } from './app.ts'
import { addDocuments, deleteWhileReading } from './documents.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { addTask } from './work.ts'

let test: TestDatabase
let app: TestApp
let company: TestCompany
/** Runs sales, and nothing else. */
let manager: Awaited<ReturnType<TestCompany['join']>>
/** Works in sales, and only reads. */
let seller: Awaited<ReturnType<TestCompany['join']>>
beforeAll(async () => {
  test = await createTestDatabase()
  app = await openTestApp(test)
  company = await app.company()
  manager = await company.join('manager', { manages: [company.sales] })
  seller = await company.join('employee', { worksIn: company.sales })
})
afterAll(async () => {
  await app?.close()
  await test?.destroy()
})

const base64 = (content: string | Uint8Array) => Buffer.from(content).toString('base64')
const upload = (fields: Partial<DocumentUpload> = {}): DocumentUpload => ({
  title: 'Tarifa',
  departmentId: company.sales,
  sensitivity: 'internal',
  trusted: true,
  fileName: 'tarifa.md',
  format: 'text/markdown',
  contentBase64: base64('# Tarifa\n\nInstalar un split: 290 €\n'),
  ...fields,
})
const input = (fields: Partial<DocumentInput> = {}): DocumentInput => {
  const { title, departmentId, sensitivity, trusted } = upload(fields)
  return { title, departmentId, sensitivity, trusted }
}
/** Uploads it and gives its card. */
async function added(browser: Browser, fields: Partial<DocumentUpload> = {}) {
  const { status, data, error } = await browser.call('uploadDocument', { body: upload(fields) })
  if (status !== 200) throw new Error(`No se ha subido: ${error?.message}`)
  return data
}
const original = async (browser: Browser, documentId: string) =>
  browser.raw(
    'GET',
    await browser.addressOf(DOCUMENT_ORIGINAL_PATH.replace('{documentId}', documentId)),
  )
const lastAudit = () =>
  test.database.withOrg(company.orgId, async (tx) => {
    const [row] = await tx.select().from(auditLog).orderBy(desc(auditLog.at)).limit(1)
    return row
  })
const rowOf = (id: string) =>
  test.database.withOrg(company.orgId, async (tx) => {
    const [row] = await tx.select().from(document).where(eq(document.id, id))
    return row
  })
const agentIn = (departmentId: string | null) => ({
  id: randomUUID(),
  name: 'Agente',
  departmentId,
})
const foundBy = async (departmentId: string, query: string) =>
  test.database.withOrg(company.orgId, async (tx) => {
    const { output } = await searchDocuments(tx, agentIn(departmentId), { query })
    return output.hits.map(({ title }) => title)
  })

describe('uploading a document', () => {
  it('keeps the original as it came, and what agents read of it', async () => {
    const csv = Buffer.from('C\xf3digo;Precio\r\nBN-S25;1.120,00 \x80\r\n', 'latin1')
    const { status, data } = await manager.browser.call('uploadDocument', {
      body: upload({
        title: 'Precios de invierno',
        fileName: 'precios.csv',
        format: 'text/csv',
        contentBase64: base64(csv),
        sensitivity: 'sensitive',
      }),
    })
    const table = '| Código | Precio |\n| --- | --- |\n| BN-S25 | 1.120,00 € |\n'
    expect(status).toBe(200)
    expect(data).toMatchObject({
      title: 'Precios de invierno',
      departmentId: company.sales,
      kind: 'reference',
      format: 'text/csv',
      sensitivity: 'sensitive',
      trusted: true,
      characters: table.length,
      createdBy: { type: 'user', id: manager.userId, label: manager.name },
      taskId: null,
      excerpt: null,
    })
    const read = await seller.browser.call('getDocument', { params: { documentId: data.id } })
    expect(read.data).toEqual({ document: data, text: table, sources: [] })
    const file = await original(seller.browser, data.id)
    expect(Buffer.from(await file.arrayBuffer()).equals(csv)).toBe(true)
    expect(await foundBy(company.sales, 'precios de invierno')).toEqual(['Precios de invierno'])
  })

  it('takes a PDF, and rejects a scanned one saying why without leaving anything behind', async () => {
    const pdf = writePdf([
      [{ text: 'La garantía es de tres años en los equipos de pared.', y: 700 }],
      [{ text: 'La instalación tiene dos años más, contados desde la obra.', y: 700 }],
    ])
    const card = await added(manager.browser, {
      title: 'Garantía del fabricante',
      fileName: 'garantia.pdf',
      format: 'application/pdf',
      contentBase64: base64(pdf),
      trusted: false,
    })
    expect(card).toMatchObject({ format: 'application/pdf', trusted: false })

    const put = vi.spyOn(app.storage, 'put')
    const scan = await manager.browser.call('uploadDocument', {
      body: upload({
        title: 'Escaneado',
        format: 'application/pdf',
        contentBase64: base64(writePdf([[]], { scanned: true })),
      }),
    })
    expect(scan.status).toBe(400)
    expect(scan.error?.message).toMatch(/escaneado/)
    expect(scan.error?.issues).toEqual([{ path: ['contentBase64'], message: scan.error?.message }])
    expect(put).not.toHaveBeenCalled()
    put.mockRestore()
    const { data } = await manager.browser.call('listDocuments')
    expect(data.documents.map(({ title }) => title)).not.toContain('Escaneado')
  })

  it('measures its title once it is clean, because there are letters that are written with two', async () => {
    const title = '\u0958'.repeat(200)
    const { id } = await added(manager.browser)
    for (const { status, error } of [
      await manager.browser.call('uploadDocument', { body: upload({ title }) }),
      await manager.browser.call('updateDocument', {
        params: { documentId: id },
        body: input({ title }),
      }),
    ]) {
      expect(status).toBe(400)
      expect(error?.issues).toEqual([
        { path: ['title'], message: 'No puede pasar de 200 caracteres.' },
      ])
    }
  })

  it('takes one of five megabytes, and not a bigger one', async () => {
    const page = [{ text: 'Un manual con muchas fotos, que aquí no cuentan para nada.', y: 700 }]
    const file = { title: 'Manual con fotos', format: 'application/pdf' as const }
    const fits = writePdf([page], { bytes: DOCUMENT_MAX_BYTES })
    expect(fits).toHaveLength(DOCUMENT_MAX_BYTES)
    const card = await added(manager.browser, { ...file, contentBase64: base64(fits) })
    expect(card.characters).toBeLessThan(100)
    // By little or by a lot, what is said is the size of the file, not of what travels.
    for (const [bytes, said] of [
      [DOCUMENT_MAX_BYTES + 3, 'El fichero no puede pasar de 5 MB.'],
      [DOCUMENT_MAX_BYTES * 2, 'Es demasiado grande: aquí caben 5 MB como mucho.'],
    ] as const) {
      const contentBase64 = base64(writePdf([page], { bytes }))
      const body = upload({ ...file, contentBase64 })
      const { status, error } = await manager.browser.call('uploadDocument', { body })
      expect([status, error?.issues?.[0]?.message ?? error?.message]).toEqual([400, said])
    }
  })

  it('does not keep the rest of the company waiting, however much work it gives', async () => {
    // One letter that is eighteen when it is looked for.
    const heavy = base64('ﷺ'.repeat(300_000))
    const before = performance.eventLoopUtilization()
    const card = await added(manager.browser, { format: 'text/plain', contentBase64: heavy })
    const { utilization } = performance.eventLoopUtilization(before)
    expect(card.characters).toBe(300_000)
    expect(utilization).toBeLessThan(0.3)
    await manager.browser.call('deleteDocument', { params: { documentId: card.id } })
  })

  it('is for whoever edits the documents of that department, and the common ones for the whole company', async () => {
    const attempts: [string, Browser, string | null, number][] = [
      ['who only works there', seller.browser, company.sales, 403],
      ['who runs another one', manager.browser, company.support, 403],
      ['a manager, for everybody', manager.browser, null, 403],
      ['the owner, for everybody', company.owner.browser, null, 200],
      ['the owner, in any of them', company.owner.browser, company.support, 200],
      ['the owner, in one that does not exist', company.owner.browser, randomUUID(), 400],
      ['the owner, in something that is not one', company.owner.browser, 'ventas', 400],
    ]
    for (const [who, browser, departmentId, status] of attempts) {
      const result = await browser.call('uploadDocument', {
        body: upload({ title: `Prueba de permisos: ${who}`, departmentId }),
      })
      expect([who, result.status]).toEqual([who, status])
    }
    const { data } = await company.owner.browser.call('listDocuments')
    expect(
      data.documents.filter(({ title }) => title.startsWith('Prueba de permisos')),
    ).toHaveLength(2)
  })

  it('is not even opened when it comes from somebody without permission', async () => {
    const broken = { format: 'application/pdf' as const, contentBase64: base64('no soy un PDF') }
    const tried = async (browser: Browser) =>
      (await browser.call('uploadDocument', { body: upload(broken) })).status
    expect(await tried(seller.browser)).toBe(403)
    expect(await tried(manager.browser)).toBe(400)
  })

  it('leaves a trace, with the name the file came with and without what it says', async () => {
    const card = await added(manager.browser, { title: 'Con rastro', fileName: '../../fuera.md' })
    const trace = await lastAudit()
    expect(trace).toMatchObject({
      action: 'document.uploaded',
      actor: { type: 'user', id: manager.userId },
      subject: { type: 'document', id: card.id, label: 'Con rastro' },
      departmentId: company.sales,
      data: { fileName: '../../fuera.md', format: 'text/markdown', trusted: true },
    })
    // Not only the figure: an identifier may have the same three by chance.
    expect(JSON.stringify(trace)).not.toMatch(/Instalar un split|290 €/)
  })
})

it('only an offer comes out of a task: what agents consult would be opened by whoever asked for it', async () => {
  const taskId = await test.database.withOrg(company.orgId, (tx) => addTask(tx))
  const addOne = (kind: 'reference' | 'offer') =>
    test.database
      .withOrg(company.orgId, (tx) =>
        addDocuments(tx, [{ kind, taskId, departmentId: company.sales }]),
      )
      .then(
        () => null,
        (error: Error) => (error.cause as { constraint?: string }).constraint,
      )
  expect(await addOne('reference')).toBe('document_of_a_task_is_an_offer')
  expect(await addOne('offer')).toBeNull()
})

describe('the file and its row', () => {
  it('are written in that order, and if the row fails the file goes', async () => {
    const storage = openMemoryStorage()
    let kept = ''
    const failing = test.database.withOrg(company.orgId, (tx) =>
      keepFile(tx, storage, new Uint8Array([1]), async (fileId) => {
        kept = fileId
        expect(await storage.get(company.orgId, fileId)).toEqual(new Uint8Array([1]))
        throw new Error('no se puede escribir')
      }),
    )
    await expect(failing).rejects.toThrow('no se puede escribir')
    expect(await storage.get(company.orgId, kept)).toBeNull()
  })

  it('have no row when the disk fails', async () => {
    const write = vi.fn()
    const full = { ...openMemoryStorage(), put: () => Promise.reject(new Error('disco lleno')) }
    const failing = test.database.withOrg(company.orgId, (tx) =>
      keepFile(tx, full, new Uint8Array([1]), write),
    )
    await expect(failing).rejects.toThrow('disco lleno')
    expect(write).not.toHaveBeenCalled()
  })
})

describe('reading documents', () => {
  let ours: string
  let common: string
  let theirs: string
  beforeAll(async () => {
    const { browser } = company.owner
    const text = { contentBase64: base64('El plazo de entrega son tres semanas.') }
    ours = (await added(browser, { ...text, title: 'Plazo en ventas' })).id
    common = (await added(browser, { ...text, title: 'Plazo común', departmentId: null })).id
    theirs = (
      await added(browser, { ...text, title: 'Plazo en soporte', departmentId: company.support })
    ).id
  })

  it('shows those of the departments whose work somebody reads, and the common ones', async () => {
    const titles = async (browser: Browser, query = {}) => {
      const { data } = await browser.call('listDocuments', { query })
      return data.documents.map(({ title }) => title).filter((title) => title.startsWith('Plazo'))
    }
    const all = ['Plazo común', 'Plazo en soporte', 'Plazo en ventas']
    const newcomer = await company.join('employee')
    expect(await titles(company.owner.browser)).toEqual(all)
    expect(await titles(seller.browser)).toEqual(['Plazo común', 'Plazo en ventas'])
    expect(await titles(newcomer.browser)).toEqual(['Plazo común'])
    // Looking at a department is looking at what its agents consult. It never reaches any further.
    const { sales, support } = company
    expect(await titles(company.owner.browser, { departmentId: support })).toEqual([
      'Plazo común',
      'Plazo en soporte',
    ])
    expect(await titles(seller.browser, { departmentId: support })).toEqual(['Plazo común'])
    expect(await titles(company.owner.browser, { departmentId: 'inventado' })).toEqual([
      'Plazo común',
    ])
    expect(await titles(seller.browser, { departmentId: sales, q: 'plazo de entrega' })).toEqual(
      (await foundBy(sales, 'plazo de entrega')).filter((title) => title.startsWith('Plazo')),
    )
    expect(await titles(seller.browser, { q: 'soporte' })).toEqual([])
  })

  it('is in alphabetical order as in Spanish, with accents, eñes and small letters in their place', async () => {
    const wanted = ['orden: ámbar', 'Orden: caña', 'orden: Cómo', 'Orden: condiciones', 'Orden: ñu']
    await test.database.withOrg(company.orgId, (tx) =>
      addDocuments(
        tx,
        wanted.toReversed().map((title) => ({ title })),
      ),
    )
    const { data } = await seller.browser.call('listDocuments')
    const titles = data.documents.map(({ title }) => title)
    expect(titles.filter((title) => /^orden/i.test(title))).toEqual(wanted)
  })

  it('comes with the passage that matches only when something is looked for', async () => {
    const listed = await seller.browser.call('listDocuments')
    expect(listed.data.documents.every(({ excerpt }) => excerpt === null)).toBe(true)
    const found = await seller.browser.call('listDocuments', { query: { q: 'semanas de entrega' } })
    expect(found.data.documents.map(({ excerpt }) => excerpt)).toEqual([
      'El plazo de entrega son tres semanas.',
      'El plazo de entrega son tres semanas.',
    ])
  })

  it('tells offers from what agents consult, and looks for them only when asked', async () => {
    await test.database.withOrg(company.orgId, (tx) =>
      addDocuments(tx, [
        { title: 'Oferta para el molino', kind: 'offer', departmentId: company.sales },
      ]),
    )
    const titles = async (query: Record<string, string>) =>
      (await seller.browser.call('listDocuments', { query })).data.documents.map(
        ({ title }) => title,
      )
    expect(await titles({ kind: 'offer' })).toEqual(['Oferta para el molino'])
    expect(await titles({ kind: 'reference' })).not.toContain('Oferta para el molino')
    expect(await titles({})).toContain('Oferta para el molino')
    expect(await titles({ q: 'molino' })).toEqual([])
    expect(await titles({ q: 'molino', kind: 'offer' })).toEqual(['Oferta para el molino'])
  })

  it('answers the same for one out of reach and for one that does not exist', async () => {
    const params = (documentId: string) => ({ params: { documentId } })
    const answers = async (id: string) => {
      const { browser } = manager
      const file = await original(browser, id)
      return [
        await browser.call('getDocument', params(id)),
        await browser.call('updateDocument', { ...params(id), body: input() }),
        await browser.call('deleteDocument', params(id)),
        { status: file.status, error: ((await file.json()) as { error: unknown }).error },
      ].map(({ status, error }) => ({ status, error }))
    }
    const nowhere = await answers(randomUUID())
    expect(nowhere.map(({ status }) => status)).toEqual([404, 404, 404, 404])
    expect(await answers(theirs)).toEqual(nowhere)
    expect(await answers('no-es-un-identificador')).toEqual(nowhere)
    expect(await rowOf(theirs)).toBeDefined()

    const agent = agentIn(company.sales)
    const asAgent = (documentId: string) =>
      test.database.withOrg(company.orgId, (tx) => readDocument(tx, agent, { documentId, part: 1 }))
    const refused = await asAgent(randomUUID()).catch((error: Error) => error.message)
    await expect(asAgent(theirs)).rejects.toThrow(refused as string)
    await expect(asAgent('x')).rejects.toThrow(refused as string)
    expect((await asAgent(ours)).output.title).toBe('Plazo en ventas')
    expect((await asAgent(common)).output.title).toBe('Plazo común')
  })

  it('answers that it does not exist when somebody deletes it half way, and not with half of it', async () => {
    const params = (documentId: string) => ({ params: { documentId } })
    const nowhere = await manager.browser.call('getDocument', params(randomUUID()))
    const inHands = async () => (await added(manager.browser, { title: 'Entre las manos' })).id

    const whole = await inHands()
    const asked = await deleteWhileReading(test, whole, () =>
      seller.browser.call('getDocument', params(whole)),
    )
    expect([asked.status, asked.error]).toEqual([404, nowhere.error])

    const part = await inHands()
    const asAgent = deleteWhileReading(test, part, () =>
      test.database.withOrg(company.orgId, (tx) =>
        readDocument(tx, agentIn(company.sales), { documentId: part, part: 1 }),
      ),
    )
    await expect(asAgent).rejects.toThrow(nowhere.error?.message)

    const file = await inHands()
    const get = vi.spyOn(app.storage, 'get').mockImplementationOnce(async () => {
      await manager.browser.call('deleteDocument', params(file))
      return null
    })
    const download = await original(seller.browser, file)
    expect(get).toHaveBeenCalled()
    expect([download.status, ((await download.json()) as { error: unknown }).error]).toEqual([
      404,
      nowhere.error,
    ])
  })
})

describe('changing a document', () => {
  const change = (browser: Browser, documentId: string, body: DocumentInput) =>
    browser.call('updateDocument', { params: { documentId }, body })

  it('takes effect at once in what agents find and in how they have to treat it', async () => {
    const card = await added(manager.browser, { title: 'Escalera vieja' })
    const { status, data } = await change(manager.browser, card.id, {
      title: 'Andamio nuevo',
      departmentId: company.sales,
      sensitivity: 'sensitive',
      trusted: false,
    })
    expect(status).toBe(200)
    expect(data).toEqual({
      ...card,
      title: 'Andamio nuevo',
      sensitivity: 'sensitive',
      trusted: false,
      updatedAt: data.updatedAt,
    })
    expect(Date.parse(data.updatedAt)).toBeGreaterThan(Date.parse(card.updatedAt))
    expect(await foundBy(company.sales, 'escalera')).toEqual([])
    const { output, dataUsed } = await test.database.withOrg(company.orgId, (tx) =>
      searchDocuments(tx, agentIn(company.sales), { query: 'andamio' }),
    )
    expect(output.hits).toMatchObject([{ documentId: card.id, trusted: false }])
    expect(dataUsed).toMatchObject([{ id: card.id, sensitivity: 'sensitive', trusted: false }])
    expect(await lastAudit()).toMatchObject({
      action: 'document.updated',
      subject: { id: card.id, label: 'Andamio nuevo' },
      data: {
        before: { title: 'Escalera vieja', sensitivity: 'internal', trusted: true },
        after: { title: 'Andamio nuevo', sensitivity: 'sensitive', trusted: false },
      },
    })
  })

  it('needs permission where it is and where it goes', async () => {
    const card = await added(company.owner.browser, { title: 'De un sitio a otro' })
    const common = await added(company.owner.browser, { title: 'De todos', departmentId: null })
    const attempts: [Browser, string, string | null, number][] = [
      [seller.browser, card.id, company.sales, 403],
      [manager.browser, card.id, company.support, 403],
      [manager.browser, card.id, null, 403],
      [manager.browser, common.id, company.sales, 403],
      [company.owner.browser, card.id, randomUUID(), 400],
      [company.owner.browser, card.id, company.support, 200],
    ]
    for (const [browser, id, departmentId, status] of attempts) {
      const result = await change(browser, id, input({ title: 'Cambiado', departmentId }))
      expect(result.status).toBe(status)
    }
    expect(await rowOf(common.id)).toMatchObject({ title: 'De todos', departmentId: null })
    // From now on it belongs to the other department, and its agents are the ones who find it.
    expect(await foundBy(company.support, 'cambiado')).toEqual(['Cambiado'])
    expect(await foundBy(company.sales, 'cambiado')).toEqual([])
    expect((await change(manager.browser, card.id, input())).status).toBe(404)
  })

  it('leaves its trace in the department that loses it when it becomes of everybody', async () => {
    const card = await added(company.owner.browser, { title: 'Ya no es solo nuestro' })
    await change(company.owner.browser, card.id, input({ title: card.title, departmentId: null }))
    expect(await rowOf(card.id)).toMatchObject({ departmentId: null })
    expect(await lastAudit()).toMatchObject({
      action: 'document.updated',
      subject: { id: card.id },
      departmentId: company.sales,
    })
  })
})

describe('deleting a document', () => {
  const remove = (browser: Browser, documentId: string) =>
    browser.call('deleteDocument', { params: { documentId } })

  it('takes away its text, its file and its place in every search', async () => {
    const card = await added(manager.browser, { title: 'Para borrar' })
    const row = await rowOf(card.id)
    expect(await app.storage.get(company.orgId, row?.fileId ?? '')).not.toBeNull()
    expect(await foundBy(company.sales, 'borrar')).toEqual(['Para borrar'])

    expect((await remove(manager.browser, card.id)).data).toEqual({ ok: true })
    expect(await foundBy(company.sales, 'borrar')).toEqual([])
    expect(await rowOf(card.id)).toBeUndefined()
    expect(await app.storage.get(company.orgId, row?.fileId ?? '')).toBeNull()
    expect((await original(manager.browser, card.id)).status).toBe(404)
    expect((await remove(manager.browser, card.id)).status).toBe(404)
    expect(await lastAudit()).toMatchObject({
      action: 'document.deleted',
      subject: { type: 'document', id: card.id, label: 'Para borrar' },
      departmentId: company.sales,
    })
  })

  it('is not for whoever only reads it, and leaves everything in its place', async () => {
    const card = await added(manager.browser, { title: 'Intocable' })
    expect((await remove(seller.browser, card.id)).status).toBe(403)
    expect(await foundBy(company.sales, 'intocable')).toEqual(['Intocable'])
    expect((await original(seller.browser, card.id)).status).toBe(200)
  })

  it('waits for whoever is moving it, and afterwards it may not be theirs to delete', async () => {
    const card = await added(manager.browser, { title: 'En plena mudanza' })
    const [moved, seen] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    const moving = test.database.withOrg(company.orgId, async (tx) => {
      const [departmentId, isIt] = [company.support, eq(document.id, card.id)]
      await tx.update(document).set({ departmentId }).where(isIt)
      moved.resolve()
      await seen.promise
    })
    await moved.promise
    const removing = remove(manager.browser, card.id)
    const admin = await test.connect('admin')
    await expect
      .poll(async () => {
        const { rows } = await admin.query(
          `SELECT FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        )
        return rows.length
      })
      .toBe(1)
    seen.resolve()
    await moving
    expect((await removing).status).toBe(404)
    expect(await rowOf(card.id)).toMatchObject({ departmentId: company.support })
  })

  it('is done even if the file does not want to go, and it is written down', async () => {
    const card = await added(manager.browser, { title: 'Con el fichero abierto' })
    const row = await rowOf(card.id)
    const told = vi.spyOn(console, 'error').mockImplementation(() => {})
    const inUse = Object.assign(new Error('lo que ponía el documento'), { code: 'EBUSY' })
    const stuck = vi.spyOn(app.storage, 'remove').mockRejectedValueOnce(inUse)
    expect((await remove(manager.browser, card.id)).status).toBe(200)
    expect(await rowOf(card.id)).toBeUndefined()
    // What failed and with which file, in letters. Never an error as it comes, which can carry anything.
    expect(told.mock.calls).toEqual([[expect.stringMatching(/EBUSY/)]])
    expect(told.mock.calls[0]?.[0]).toContain(row?.fileId)
    expect(told.mock.calls[0]?.[0]).not.toContain('ponía')
    stuck.mockRestore()
    told.mockRestore()
  })

  it('does not touch the file until it is certain that the document is gone', async () => {
    const card = await added(manager.browser, { title: 'Que no se deja borrar' })
    const admin = await test.connect('admin')
    // It fails when everything has been done and only confirming it is left.
    await admin.query(`
      CREATE FUNCTION public.do_not_confirm() RETURNS trigger LANGUAGE plpgsql
        AS 'BEGIN RAISE EXCEPTION ''no se confirma''; END';
      CREATE CONSTRAINT TRIGGER do_not_confirm AFTER DELETE ON document
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.do_not_confirm()`)
    const told = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await remove(manager.browser, card.id)).status).toBe(500)
    told.mockRestore()
    await admin.query(`
      DROP TRIGGER do_not_confirm ON document;
      DROP FUNCTION public.do_not_confirm()`)
    await admin.end()
    expect(await rowOf(card.id)).toBeDefined()
    expect((await original(manager.browser, card.id)).status).toBe(200)
  })
})

describe('downloading the original', () => {
  it('never opens inside our web, whatever it has and whatever its title says', async () => {
    const page = '<!doctype html><script>alert(1)</script>'
    const card = await added(manager.browser, {
      title: 'Año "nuevo"; filename=x.html\r\nSet-Cookie: a=b',
      fileName: 'pagina.html',
      format: 'text/plain',
      contentBase64: base64(page),
    })
    const file = await original(seller.browser, card.id)
    expect(file.status).toBe(200)
    expect(await file.text()).toBe(page)
    const headers = Object.fromEntries(file.headers)
    expect(headers).toMatchObject({
      'content-type': 'application/octet-stream',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; sandbox",
    })
    expect(headers['set-cookie']).toBeUndefined()
    expect(headers['content-disposition']).toMatch(
      /^attachment; filename="[ -!#-~]+\.txt"; filename\*=UTF-8''A%C3%B1o[\w%.*'()~-]+\.txt$/,
    )
  })

  it('says it when the file is not where it should be', async () => {
    const card = await added(manager.browser, { title: 'Sin fichero' })
    const row = await rowOf(card.id)
    await app.storage.remove(company.orgId, row?.fileId ?? '')
    const told = vi.spyOn(console, 'error').mockImplementation(() => {})
    const file = await original(manager.browser, card.id)
    expect(file.status).toBe(500)
    expect(told).toHaveBeenCalled()
    told.mockRestore()
  })
})
