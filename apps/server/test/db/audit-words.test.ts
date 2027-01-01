import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import type { AuditEntry, Person } from '@office/contracts/api'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { findOrchestrator } from '../../src/modules/agents/index.ts'
import { auditLog } from '../../src/modules/audit/tables.ts'
import { prepareOffer } from '../../src/modules/knowledge/index.ts'
import { question } from '../../src/modules/work/tables.ts'
import { createRecord, openTestApp, type TestApp, type TestCompany } from './app.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { createPerson, updateMine, updatePerson } from './people.ts'
import { addStep, addTask } from './work.ts'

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

/** What is written of each thing that is done, in the order in which it was: one row for each action. */
async function doEverything(company: TestCompany) {
  const { orgId, owner, sales, support, join } = company
  const { browser } = owner
  const done = async <T extends { status: number; data: unknown; error: unknown }>(
    answer: Promise<T>,
  ): Promise<T['data']> => {
    const { status, data, error } = await answer
    expect(status, JSON.stringify(error)).toBe(200)
    return data
  }
  const nothing = { managedDepartmentIds: [], personId: null }

  // Access.
  const guest = await app.signedIn({ name: 'Laura Benítez' })
  const recordId = await createRecord(test, orgId, 'Laura Benítez')
  const invite = async (email: string, fields = {}) =>
    (await done(
      browser.call('createInvitation', {
        body: { email, role: 'employee', ...nothing, ...fields },
      }),
    )) as { id: string }
  const cancelled = await invite('nadie@prueba.example', {
    role: 'manager',
    managedDepartmentIds: [sales, support],
  })
  await done(browser.call('cancelInvitation', { params: { invitationId: cancelled.id } }))
  const accepted = await invite(guest.email, { personId: recordId })
  await done(guest.browser.call('acceptInvitation', { params: { invitationId: accepted.id } }))
  const nuria = await join('admin', { name: 'Nuria Campos' })
  await done(
    nuria.browser.call('createInvitation', {
      body: { email: 'amiga@prueba.example', role: 'auditor', ...nothing },
    }),
  )
  const params = { userId: nuria.userId }
  const role = { role: 'manager' as const, managedDepartmentIds: [support], personId: null }
  await done(browser.call('updateMember', { params, body: role }))
  await done(browser.call('removeMember', { params }))

  // The office.
  const plan = {
    schema: 'office-plan/1' as const,
    tileMeters: 0.5 as const,
    name: 'Planta baja',
    floors: [
      { id: 'baja', name: 'Baja', level: 0, heightMeters: 3, rooms: [], walls: [], objects: [] },
    ],
  }
  await done(browser.call('savePlan', { body: { plan, baseVersion: null, note: 'La primera' } }))
  await done(browser.call('restorePlanVersion', { params: { version: 1 } }))

  // Agents.
  const input = {
    name: 'Agente de ventas',
    departmentId: sales,
    color: '#335577',
    instructions: 'Preparas ofertas.',
    tools: ['documents.search' as const, 'documents.read' as const],
    autonomy: null,
    perTaskUsd: null,
    perDayUsd: 1,
  }
  const agent = (await done(browser.call('createAgent', { body: input }))) as {
    id: string
    updatedAt: string
  }
  await done(
    browser.call('updateAgent', {
      params: { agentId: agent.id },
      body: {
        ...input,
        name: 'Agente de soporte',
        departmentId: support,
        color: '#775533',
        instructions: 'Atiendes averías.',
        tools: ['documents.search', 'directory.find'],
        autonomy: 'supervised',
        perTaskUsd: 0.1,
        basedOn: agent.updatedAt,
      },
    }),
  )
  for (const scope of [
    { type: 'organization' as const },
    { type: 'department' as const, id: support },
    { type: 'agent' as const, id: agent.id },
  ]) {
    for (const halted of [true, false]) {
      const body = { scope, halted, reason: halted ? 'Hay que mirarlo' : null }
      await done(browser.call('haltAgents', { body }))
    }
  }
  const limits = { autonomy: 'blocked' as const, ceiling: 'supervised' as const }
  const money = { perTaskUsd: 0.05, perDayUsd: null }
  await done(
    browser.call('updateDepartmentPolicy', {
      params: { departmentId: support },
      body: { ...limits, ...money, forbiddenTools: ['directory.find'] },
    }),
  )
  await done(
    browser.call('updateOrganizationPolicy', {
      body: {
        autonomy: 'supervised',
        ceiling: 'semiautonomous',
        perTaskUsd: 0.2,
        perDayUsd: 2,
        forbiddenTools: [],
      },
    }),
  )
  await done(browser.call('deleteAgent', { params: { agentId: agent.id } }))

  // Documents.
  const paper = {
    title: 'Tarifa 2026',
    departmentId: null,
    sensitivity: 'internal' as const,
    trusted: true,
  }
  const file = {
    fileName: 'tarifa.txt',
    format: 'text/plain' as const,
    contentBase64: Buffer.from('Instalar un split: 290 €').toString('base64'),
  }
  const uploaded = (await done(
    browser.call('uploadDocument', { body: { ...paper, ...file } }),
  )) as { id: string }
  await test.database.withOrg(orgId, async (tx) =>
    prepareOffer(
      tx,
      { id: randomUUID(), name: 'Agente de ventas', departmentId: sales },
      {
        title: 'Oferta para la panadería',
        client: { name: 'Panadería Sol', company: null },
        lines: [
          {
            concept: 'Instalar un split',
            quantity: 1,
            unit: 'ud',
            unitPriceEur: 290,
            documentId: uploaded.id,
          },
        ],
        conditions: [],
        assumptions: [],
      },
      { storage: app.storage, taskId: await addTask(tx), parts: [], dataUsed: [] },
    ),
  )
  await done(
    browser.call('updateDocument', {
      params: { documentId: uploaded.id },
      body: { title: 'Tarifa', departmentId: sales, sensitivity: 'sensitive', trusted: false },
    }),
  )
  await done(browser.call('deleteDocument', { params: { documentId: uploaded.id } }))

  // Departments, responsibilities and records.
  const department = { name: 'Taller', color: '#112233', description: null }
  const { id: departmentId } = (await done(
    browser.call('createDepartment', { body: department }),
  )) as { id: string }
  await done(
    browser.call('updateDepartment', {
      params: { departmentId },
      body: { name: 'Taller central', color: '#332211', description: 'Montajes.' },
    }),
  )
  const duty = { name: 'Cierre de ventas', description: null, departmentId: sales }
  const { id: responsibilityId } = (await done(
    browser.call('createResponsibility', { body: duty }),
  )) as { id: string }
  await done(
    browser.call('updateResponsibility', {
      params: { responsibilityId },
      body: {
        ...duty,
        name: 'Cierre',
        description: 'Mientras Rosa está de baja.',
        acknowledgedFindings: true,
      },
    }),
  )
  const rosa = (await createPerson(browser, 'Rosa Gil', { departmentId: sales })).data
  const changes = {
    name: 'Rosa Gil, de baja',
    jobTitle: 'Comercial',
    departmentId: support,
    responsibilityIds: [responsibilityId],
    schedule: { timezone: 'Europe/Madrid', days: [{ day: 1, from: '09:00', to: '14:00' }] },
    acknowledgedFindings: true,
  }
  await done(updatePerson(browser, rosa, changes))
  const { person: own } = (await done(guest.browser.call('getMyRecord'))) as { person: Person }
  await done(updateMine(guest.browser, own, { channel: { kind: 'office', value: 'Mesa 4' } }))
  await done(browser.call('deletePerson', { params: { personId: rosa.id } }))
  await done(browser.call('deleteResponsibility', { params: { responsibilityId } }))
  await done(browser.call('deleteDepartment', { params: { departmentId } }))

  // Tasks. Nobody does them here: how each one is has been put by hand.
  const ask = async (text: string) =>
    (await done(browser.call('createTask', { body: { text, budgetUsd: 0.1 } }))) as { id: string }
  const { id: taskId } = await ask('Llama a Ana Ferrer, 600 11 22 33, que gana 21.000 €')
  const questionId = randomUUID()
  await test.database.withOrg(orgId, async (tx) => {
    const agentId = await findOrchestrator(tx)
    const stepId = await addStep(tx, { taskId, kind: 'plan', agentId, stopped: 'stuck' })
    const about = 'information'
    const text = '¿Qué le pasa a Rosa?'
    await tx.insert(question).values({ id: questionId, taskId, stepId, agentId, about, text })
  })
  await done(
    browser.call('answerQuestion', {
      params: { questionId },
      body: { optionId: null, text: 'Tiene lumbago.' },
    }),
  )
  await done(browser.call('resumeTask', { params: { taskId }, body: { extraBudgetUsd: 0.5 } }))
  await done(browser.call('cancelTask', { params: { taskId } }))

  return test.database.withOrg(orgId, (tx) => tx.select().from(auditLog).orderBy(auditLog.at))
}

/** «text · label: value · label: value». */
const said = ({ text, details }: Pick<AuditEntry, 'text' | 'details'>) =>
  [text, ...details.map(({ label, value }) => `${label}: ${value}`)].join(' · ')

/** The modules whose words are looked at here. */
const MODULES = ['agents', 'knowledge', 'office', 'org', 'people', 'work']
function actionsInSource() {
  const all = MODULES.flatMap((name) => {
    const folder = new URL(`../../src/modules/${name}/`, import.meta.url)
    return readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .flatMap((file) => {
        const source = readFileSync(new URL(file.replaceAll('\\', '/'), folder), 'utf8')
        return [...source.matchAll(/writeAudit\((?:.|\n)*?action:(.*)/g)].flatMap(([, line = '']) =>
          [...line.matchAll(/'([a-z_]+\.[a-z_]+)'/g)].map(([, action = '']) => action),
        )
      })
  })
  return [...new Set(all)].toSorted()
}

it('says what each person has done as somebody would tell it, with the names of then', async () => {
  const company = await app.company()
  const rows = await doEverything(company)
  expect([...new Set(rows.map(({ action }) => action))].toSorted()).toEqual(actionsInSource())

  // Neither in what nobody gets to see: nothing can be taken out of the log.
  const ofTasks = JSON.stringify(rows.filter(({ topic }) => topic === 'work'))
  expect(ofTasks).not.toMatch(/Ana Ferrer|21\.000|lumbago/)

  const lines = rows.map((row) =>
    `${row.topic}: ${said(row)}`.replace(/ha invitado a [0-9a-f]{8}@/, 'ha invitado a laura@'),
  )
  expect(lines).toMatchInlineSnapshot(`
    [
      "access: ha creado la empresa «Taller Sur»",
      "access: ha invitado a nadie@prueba.example · Tipo de cuenta: responsable · Departamentos que lleva: Soporte y Ventas · Ficha: ninguna",
      "access: ha anulado la invitación a nadie@prueba.example · Tipo de cuenta: responsable",
      "access: ha invitado a laura@prueba.example · Tipo de cuenta: empleada · Departamentos que lleva: ninguno · Ficha: Laura Benítez",
      "access: ha aceptado la invitación y ya tiene acceso · Tipo de cuenta: empleada · Departamentos que lleva: ninguno · Ficha: Laura Benítez",
      "access: ha invitado a amiga@prueba.example · Tipo de cuenta: auditora · Departamentos que lleva: ninguno · Ficha: ninguna",
      "access: ha cambiado el acceso de Nuria Campos · Tipo de cuenta: de administradora a responsable · Departamentos que lleva: de ninguno a Soporte · Invitaciones suyas que se anulan: amiga@prueba.example",
      "access: ha quitado el acceso a Nuria Campos · Tipo de cuenta: responsable · Departamentos que lleva: Soporte · Ficha: ninguna",
      "office: ha guardado la planta «Planta baja» · Versión: 1 · Nota: La primera",
      "office: ha guardado la planta «Planta baja» · Versión: 2 · Nota: Recuperada la versión 1",
      "agents: ha creado el agente «Agente de ventas» · Departamento: Ventas · Autonomía: sin fijar · Gasto por tarea: sin fijar · Gasto al día: 1,00 $ · Herramientas: «Buscar en documentos» y «Leer un documento»",
      "agents: ha cambiado el agente «Agente de soporte» · Nombre: de «Agente de ventas» a «Agente de soporte» · Departamento: de Ventas a Soporte · Autonomía: de sin fijar a supervisado · Gasto por tarea: de sin fijar a 0,10 $ · Color: otro · Instrucciones: otras · Herramientas que se añaden: «Consultar el directorio» · Herramientas que se quitan: «Leer un documento»",
      "agents: ha parado a todos los agentes · Motivo: Hay que mirarlo",
      "agents: ha vuelto a poner en marcha a todos los agentes · Lo había parado: Olga Dueña",
      "agents: ha parado a los agentes de Soporte · Motivo: Hay que mirarlo",
      "agents: ha vuelto a poner en marcha a los agentes de Soporte · Lo había parado: Olga Dueña",
      "agents: ha parado al agente «Agente de soporte» · Motivo: Hay que mirarlo",
      "agents: ha vuelto a poner en marcha al agente «Agente de soporte» · Lo había parado: Olga Dueña",
      "agents: ha cambiado los límites de Soporte · Autonomía: de sin fijar a bloqueado · Techo de autonomía: de sin fijar a supervisado · Gasto por tarea: de sin fijar a 0,05 $ · Herramientas prohibidas que se añaden: «Consultar el directorio»",
      "agents: ha cambiado los límites de toda la empresa · Techo de autonomía: de autónomo a semiautónomo · Gasto por tarea: de 0,25 $ a 0,20 $",
      "agents: ha borrado el agente «Agente de soporte» · Departamento: Soporte · Autonomía: supervisado · Gasto por tarea: 0,10 $ · Gasto al día: 1,00 $ · Herramientas: «Buscar en documentos» y «Consultar el directorio»",
      "documents: ha subido el documento «Tarifa 2026» · Departamento: todos · Contenido: interno · Escrito por: gente de la empresa · Fichero: tarifa.txt",
      "documents: ha preparado la oferta «Oferta para la panadería» · Total sin IVA: 290,00 € · Precios sacados de: «Tarifa 2026»",
      "documents: ha cambiado los datos del documento «Tarifa» · Título: de «Tarifa 2026» a «Tarifa» · Departamento: de todos a Ventas · Contenido: de interno a delicado · Escrito por: de gente de la empresa a gente de fuera",
      "documents: ha borrado el documento «Tarifa» · Departamento: Ventas · Contenido: delicado · Escrito por: gente de fuera",
      "people: ha creado el departamento «Taller»",
      "people: ha cambiado el departamento «Taller central» · Nombre: de «Taller» a «Taller central» · Color: otro · Descripción: otra",
      "people: ha creado la responsabilidad «Cierre de ventas» · Departamento: Ventas",
      "people: ha cambiado la responsabilidad «Cierre» · Qué ha cambiado: nombre y descripción · Avisos que se han leído y aceptado: descripción",
      "people: ha creado la ficha de Rosa Gil · Departamento: Ventas",
      "people: ha cambiado la ficha de Rosa Gil · Qué ha cambiado: nombre, puesto, departamento, responsabilidades y horario · Avisos que se han leído y aceptado: nombre",
      "people: ha corregido su ficha · Qué ha cambiado: canal",
      "people: ha borrado la ficha de Rosa Gil · Departamento: Soporte",
      "people: ha borrado la responsabilidad «Cierre»",
      "people: ha borrado el departamento «Taller central»",
      "work: ha pedido una tarea · Presupuesto: 0,10 $",
      "work: ha contestado a una pregunta de una tarea · Qué se preguntaba: un dato",
      "work: ha hecho seguir una tarea · Presupuesto que se añade: 0,50 $",
      "work: ha cancelado una tarea",
    ]
  `)

  // The ones that are done for a task.
  expect(rows.filter(({ taskId }) => taskId).map(({ action }) => action)).toEqual([
    'offer.prepared',
    'task.requested',
    'question.answered',
    'task.resumed',
    'task.cancelled',
  ])
  // What somebody has written in one stays in it, where it can be deleted. Neither is it where only the code looks.
  expect(JSON.stringify(rows)).not.toMatch(/espalda|lumbago|Qué le pasa/)

  // Neither an identifier, nor a word that only the code knows, nor something that nobody has filled in.
  const forMachines =
    /[0-9a-f]{8}-[0-9a-f]{4}|#[0-9a-f]{6}|\b(null|undefined|true|false|owner|admin|manager|employee|auditor|supervised|blocked|semiautonomous|autonomous|internal|sensitive|public|documents\.|directory\.)\b/i
  for (const row of rows) {
    expect(said(row)).not.toMatch(forMachines)
    expect(row.text, 'va detrás de un nombre').toMatch(/^ha .*[^.]$/)
    for (const { label, value } of row.details) expect([label, value].every(Boolean)).toBe(true)
  }
})
