import { expect, type Locator, type Page, test } from '@playwright/test'
import { captureEverywhere, rest } from './helpers/captures.ts'
import { settle, tooWide } from './helpers/faults.ts'
import { api, closeTasks, enter, faults } from './helpers/people.ts'
import { askPermission, CARE } from './helpers/permission.ts'

/**
 * What waits for somebody, saying yes or no to an agent, and stopping it, against the real server. What the agent
 * asks is put in the database: see `helpers/permission.ts`.
 */
interface Asked {
  status: string
  outcome: { status: string; detail: string | null } | null
  decided: { by: { label: string }; note: string | null } | null
}
const TITLE = 'Responder a un cliente'
const NOTHING = 'No te espera nada'
const MARKETING = '0a000005-0000-4000-8000-000000000003'
/** As long as a whole task may take with the computer busy. */
const WORK = { timeout: 60_000 }

const live = async (page: Page, path: string) => {
  await page.goto(path)
  await expect(page.getByRole('status')).toHaveText('En directo')
}
const asked = (page: Page, id: string) => api<Asked>(page, 'GET', `/api/approvals/${id}`)
const tray = (page: Page) => page.getByRole('region', { name: 'Lo que te espera' })
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name })

test.beforeEach(async ({ page }) => {
  // Whatever another test left half way would be in the count of these.
  await live(page, '/lista')
  await closeTasks(page)
  await expect(button(page, NOTHING)).toBeVisible()
})
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await closeTasks(page)
  const { halts } = await api<{ halts: { scope: object }[] }>(page, 'GET', '/api/halts')
  for (const { scope } of halts) {
    await api(page, 'POST', '/api/halts', { scope, halted: false, reason: null })
  }
})

/** What a screen reader has said since now. */
const listen = (page: Page) =>
  page.evaluate(() => {
    const heard: string[] = []
    Object.assign(window, { heard })
    const node = document.querySelector('[aria-live="polite"]')
    if (!node) throw new Error('No hay dónde decir nada')
    new MutationObserver((changes) => {
      for (const { addedNodes } of changes)
        for (const one of addedNodes) heard.push(one.textContent ?? '')
    }).observe(node, { childList: true })
  })
const heard = (page: Page) => page.evaluate(() => (window as unknown as { heard: string[] }).heard)

test('un agente pide permiso: se oye una vez, se llega a su mesa con el teclado, se aprueba y se dice qué ha pasado', async ({
  page,
}) => {
  await live(page, '/')
  await expect(page.locator('.office-tag').first()).toBeAttached()
  await rest(page)
  await listen(page)
  const { approvalId } = await askPermission()
  const waiting = button(page, 'Te espera una cosa')
  await expect(waiting).toBeVisible()
  await expect
    .poll(() => heard(page))
    .toContainEqual(expect.stringContaining('Te espera algo nuevo'))

  await waiting.focus()
  await page.keyboard.press('Enter')
  await expect(tray(page)).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(tray(page).getByRole('link', { name: TITLE })).toBeFocused()
  await page.keyboard.press('Enter')
  const panel = page.getByRole('region', { name: TITLE })
  await expect(panel.getByRole('heading', { level: 2 })).toBeFocused()
  await expect(tray(page)).toBeHidden()
  await expect(page).toHaveURL(`/?ver=approval:${approvalId}`)
  // The office has gone to the desk that asks.
  await expect(page.locator('.office-tag[aria-pressed="true"]')).toHaveAttribute(
    'aria-label',
    /^Agente de atención: esperando aprobación/,
  )
  await expect(panel.getByText('Podemos pasar el martes a las 10:00')).toBeVisible()
  await expect(panel.getByText('Algo que no puedes abrir')).toBeVisible()

  await panel.getByRole('button', { name: 'Aprobar' }).focus()
  await page.keyboard.press('Enter')
  // What they have pressed is at the bottom of a long panel, and what comes of it at the top.
  await expect(panel.getByText(/Lo ha aprobado Marta Quiroga/)).toBeInViewport({ ratio: 1 })
  await expect(panel.locator(':focus')).toContainText('Aprobado')
  // It is done by another process, and the screen says what it has answered: no more and no less.
  await expect.poll(async () => (await asked(page, approvalId)).outcome, WORK).not.toBeNull()
  const { status, outcome } = await asked(page, approvalId)
  expect(status).toBe('approved')
  await expect(
    panel.getByText(
      outcome?.status === 'done' ? /ha salido hacia la bandeja de salida/ : (outcome?.detail ?? ''),
    ),
  ).toBeVisible()
  await expect(button(page, NOTHING)).toBeVisible()
  // Told once, and not again for the agent nor for each thing that it changes.
  const said = await heard(page)
  expect(said.filter((text) => /Te espera|esperando aprobación/.test(text))).toHaveLength(1)
})

test('desde la lista se llega a su fila, se rechaza diciendo por qué, y quien lo miraba a la vez se entera', async ({
  page,
  browser,
}) => {
  const nuria = await enter(browser, 'nuria.campos')
  const { approvalId } = await askPermission()
  await button(page, 'Te espera una cosa').click()
  await tray(page).getByRole('link', { name: TITLE }).click()
  await expect(page).toHaveURL(`/lista?ver=approval:${approvalId}`)
  const row = page.getByRole('row', { name: /Agente de atención/ })
  await expect(row).toHaveAttribute('aria-current', 'true')
  await expect(row).toBeInViewport()

  // She runs that department, so it waits for her too, and she is half way through saying no.
  await live(nuria, `/aprobaciones/${approvalId}`)
  await expect(button(nuria, 'Te espera una cosa')).toBeVisible()
  await button(nuria, 'Rechazar').click()
  await expect(nuria.getByRole('textbox', { name: /Por qué/ })).toBeFocused()
  await nuria.keyboard.type('Los martes no podemos')

  const panel = page.getByRole('region', { name: TITLE })
  await panel.getByRole('button', { name: 'Rechazar' }).click()
  await panel.getByRole('button', { name: 'Rechazar' }).click()
  await expect(panel.getByText(/Escribe por qué/)).toBeVisible()
  await panel.getByRole('textbox', { name: /Por qué/ }).fill('Falta decirle el precio')
  await panel.getByRole('button', { name: 'Rechazar' }).click()
  await expect(
    panel.getByText('Lo ha rechazado Marta Quiroga: «Falta decirle el precio»'),
  ).toBeVisible()
  expect((await asked(page, approvalId)).decided?.note).toBe('Falta decirle el precio')

  const notice = nuria.getByRole('status').filter({ hasText: 'Ya lo ha decidido Marta Quiroga' })
  await expect(notice).toContainText('«Los martes no podemos»')
  await expect(nuria.getByText(/Lo ha rechazado Marta Quiroga/)).toBeVisible()
  await expect(nuria.locator(':focus')).toContainText('Ya lo ha decidido')
  await expect(button(nuria, 'Aprobar')).toHaveCount(0)
  await nuria.context().close()
})

test('se cambia el texto: se retira esa petición, se abre otra con lo escrito y hay que aprobarla', async ({
  page,
}) => {
  const { approvalId } = await askPermission()
  await live(page, `/aprobaciones/${approvalId}`)
  await button(page, 'Cambiar el texto').click()
  const field = page.getByRole('textbox', { name: 'El texto del correo' })
  await expect(field).toBeFocused()
  await expect(button(page, 'Aprobar')).toHaveCount(0)
  await field.fill('Hola, Marina: pasamos el jueves a las 9:00.')
  await button(page, 'Guardar el cambio').click()
  const refused = page.getByText('Esto ya no se puede hacer.')
  await expect
    .poll(async () => (await refused.isVisible()) || !page.url().includes(approvalId))
    .toBe(true)
  if (await refused.isVisible()) {
    // What was written is still there, and the one there was goes on waiting.
    await expect(field).toHaveValue('Hola, Marina: pasamos el jueves a las 9:00.')
    expect((await asked(page, approvalId)).status).toBe('pending')
    test.skip(true, 'El servidor todavía no sabe de correo: llega con la 302')
  }
  await expect(page).not.toHaveURL(new RegExp(approvalId))
  await expect(page.getByText('pasamos el jueves a las 9:00.')).toBeVisible()
  expect((await asked(page, approvalId)).status).toBe('superseded')
  await button(page, 'Aprobar').click()
  await expect(page.getByText(/Lo ha aprobado Marta Quiroga/)).toBeVisible()
})

test('se para a un agente a medias desde otra pantalla, y al ponerlo en marcha acaba lo que tenía', async ({
  page,
}) => {
  test.setTimeout(180_000)
  const { id } = await api<{ id: string }>(page, 'POST', '/api/tasks', {
    text: 'Prepara una oferta de climatización para una oficina de 90 m² en planta baja.',
    budgetUsd: null,
  })
  await live(page, `/tareas/${id}`)
  const main = page.locator('main')
  // It has it in its hands: the orchestrator is still next to its desk.
  await expect(main.getByText(/Agente de marketing/).first()).toBeVisible(WORK)
  await button(page, 'Parar agentes').focus()
  await page.keyboard.press('Enter')
  const board = page.getByRole('region', { name: 'Parar agentes' })
  await board.getByRole('button', { name: 'Parar a Agente de marketing' }).focus()
  await page.keyboard.press('Enter')
  await expect(board.getByText('Lo ha parado Marta Quiroga.')).toBeVisible()
  await expect(
    board.getByRole('button', { name: 'Poner en marcha a Agente de marketing' }),
  ).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(board).toBeHidden()
  await expect(button(page, /^Parar agentes/)).toBeFocused()
  await expect(main.getByText(/La tiene Agente de marketing, parado por una persona/)).toBeVisible(
    WORK,
  )

  await live(page, `/lista?ver=agent:${MARKETING}`)
  const sheet = page.getByRole('region', { name: 'Agente de marketing' })
  await sheet.getByRole('button', { name: 'Volver a ponerlo en marcha' }).click()
  const question = page.getByRole('alertdialog')
  await expect(question).toContainText('Sigue por donde iba')
  await expect(question).toContainText('Agente de marketing')
  await expect(question.getByRole('button', { name: 'Dejarlo parado' })).toBeFocused()
  await question.getByRole('button', { name: 'Ponerlo en marcha' }).click()
  await expect(question).toBeHidden()
  await expect(sheet.getByRole('button', { name: 'Parar a este agente' })).toBeVisible()
  await live(page, `/tareas/${id}`)
  await expect(main.getByText('Terminada', { exact: true })).toBeVisible(WORK)
})

test('quien lleva un departamento no reanuda lo que para la dirección, y se le dice a quién pedírselo', async ({
  page,
  browser,
}) => {
  await button(page, 'Parar agentes').click()
  const board = page.getByRole('region', { name: 'Parar agentes' })
  await board.getByRole('textbox', { name: /Por qué/ }).fill('Estamos cambiando las respuestas')
  await board.getByRole('button', { name: 'Parar a todo Atención al cliente' }).click()
  await expect(
    board.getByText('Los ha parado Marta Quiroga: «Estamos cambiando las respuestas»'),
  ).toBeVisible()

  const nuria = await enter(browser, 'nuria.campos')
  await live(nuria, `/lista?ver=agent:${CARE.id}`)
  const sheet = nuria.getByRole('region', { name: CARE.name })
  await expect(sheet).toContainText('Atención al cliente está parado')
  await expect(sheet).toContainText('Pídeselo a Marta Quiroga o a quien lleva la empresa')
  await expect(sheet.getByRole('button', { name: /marcha|Parar/ })).toHaveCount(0)
  await nuria.context().close()

  // From the board too, with the question on top of it: on leaving it, one is where one was.
  const start = board.getByRole('button', { name: 'Poner en marcha a todo Atención al cliente' })
  await start.click()
  const question = page.getByRole('alertdialog')
  await page.keyboard.press('Escape')
  await expect(question).toBeHidden()
  await expect(board).toBeVisible()
  await expect(start).toBeFocused()
  await start.click()
  await question.getByRole('button', { name: 'Ponerlos en marcha' }).click()
  await expect(question).toBeHidden()
  await expect(
    board.getByRole('button', { name: 'Parar a todo Atención al cliente' }),
  ).toBeVisible()
})

test('con toda la empresa parada se dice en todas las pantallas, y se vuelve a poner en marcha allí', async ({
  page,
}) => {
  await api(page, 'POST', '/api/halts', {
    scope: { type: 'organization' },
    halted: true,
    reason: null,
  })
  const strip = page.getByRole('region', { name: 'Agentes parados' })
  for (const path of ['/', '/lista', '/organigrama', '/tareas', '/editor']) {
    await live(page, path)
    await expect(strip).toContainText('Todos los agentes están parados')
  }
  await strip.getByRole('button', { name: 'Volver a ponerlos en marcha' }).click()
  await page.getByRole('button', { name: 'Ponerlos en marcha', exact: true }).click()
  await expect(strip).toBeHidden()
})

/** What each of the four accounts of the example company finds in each address. */
const WHO = {
  'marta.quiroga': { waits: 1, decides: true, reads: true, stops: true, audits: true },
  'nuria.campos': { waits: 1, decides: true, reads: true, stops: true, audits: true },
  'irene.vidal': { waits: 0, decides: false, reads: true, stops: false, audits: true },
  'laura.benitez': { waits: 0, decides: false, reads: false, stops: false, audits: false },
} as const

test('cada una de las cuatro cuentas ve lo suyo, y nadie ve cuánto le espera a otra persona', async ({
  browser,
}) => {
  test.setTimeout(240_000)
  const { approvalId, taskId } = await askPermission()
  for (const [who, { waits, decides, reads, stops, audits }] of Object.entries(WHO)) {
    const theirs = await enter(browser, who)
    const title = theirs.getByRole('heading', { level: 1 })
    const main = theirs.locator('main')
    const name = waits ? 'Te espera una cosa' : NOTHING
    for (const path of ['/', '/lista', '/organigrama', '/tareas', `/lista?ver=agent:${CARE.id}`]) {
      await live(theirs, path)
      await expect(button(theirs, name), `${who} en ${path}`).toBeVisible()
      await expect(button(theirs, /^Parar agentes/)).toHaveCount(stops ? 1 : 0)
    }
    const sheet = theirs.getByRole('region', { name: CARE.name })
    await expect(sheet.getByText('Te espera a ti')).toHaveCount(waits)
    await expect(sheet.getByRole('link', { name: TITLE })).toHaveCount(reads ? 1 : 0)
    await expect(sheet.getByRole('button', { name: 'Parar a este agente' })).toHaveCount(
      stops ? 1 : 0,
    )

    await live(theirs, `/aprobaciones/${approvalId}`)
    await expect(title, who).toHaveText(reads ? TITLE : 'No puedes ver esta petición')
    await expect(button(theirs, 'Aprobar')).toHaveCount(decides ? 1 : 0)
    await expect(main.locator('.cloud')).toHaveCount(decides ? 1 : 0)
    if (reads && !decides) await expect(main).toContainText('Puede decidirlo quien lleva')
    if (!reads) await expect(main).not.toContainText(/Marina|martes|no existe/)

    await live(theirs, `/tareas/${taskId}`)
    await expect(title, who).toHaveText(
      reads ? 'El aire de la sala de espera hace ruido' : 'No puedes ver esta tarea',
    )
    if (reads) {
      await expect(main.getByRole('link', { name: 'Ver qué quiere hacer' })).toBeVisible()
      await expect(main.getByText('Ver quién hizo qué en esta tarea')).toHaveCount(audits ? 1 : 0)
    }
    await theirs.context().close()
  }
})

test('sin conexión no se pierde lo escrito, y al volver se sabe si llegó', async ({ page }) => {
  const { approvalId } = await askPermission()
  await live(page, `/aprobaciones/${approvalId}`)
  await button(page, 'Rechazar').click()
  await page.getByRole('textbox', { name: /Por qué/ }).fill('Falta decirle el precio')
  // It arrives, and what is lost is the answer: the worst of the two.
  await page.route('**/decision', async (route) => {
    await route.fetch()
    await route.abort()
  })
  await page.route(`**/api/approvals/${approvalId}`, (route) => route.abort())
  await button(page, 'Rechazar').click()
  await expect(page.getByText('No se sabe si tu decisión ha llegado')).toBeVisible()
  await expect(page.getByRole('textbox')).toHaveValue('Falta decirle el precio')
  await page.unroute(`**/api/approvals/${approvalId}`)
  await button(page, 'Mirar si ha llegado').click()
  await expect(
    page.getByText('Lo ha rechazado Marta Quiroga: «Falta decirle el precio»'),
  ).toBeVisible()
  await expect(page.getByText(/Ya lo ha|No se sabe/)).toHaveCount(0)
})

type Shot = { isOffice?: boolean; shown?: Locator }
const SIZES = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]
/**
 * Of a screen as it is now: that it fits, that axe has nothing to say, and its pictures to be looked at.
 * The scroll is kept when the size changes: `shown` is what has to be in the picture at every size.
 */
async function check(page: Page, name: string, { isOffice = false, shown }: Shot = {}) {
  for (const size of SIZES) {
    await page.setViewportSize(size)
    // The model takes a moment to get to its new size.
    await expect.poll(() => tooWide(page), `${name} a ${size.width}`).toEqual([])
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      expect(await faults(page), `${name} a ${size.width}, ${colorScheme}`).toEqual([])
    }
  }
  await captureEverywhere(page, `bandeja-${name}`, async () => {
    await shown?.scrollIntoViewIfNeeded()
    await settle(page)
    if (isOffice) await rest(page)
  })
}

test('se lee y cabe en el móvil y en el escritorio, en claro y en oscuro', async ({
  page,
  browser,
}) => {
  test.setTimeout(600_000)
  const { documents } = await api<{ documents: { id: string; title: string }[] }>(
    page,
    'GET',
    '/api/documents',
  )
  const { approvalId, taskId } = await askPermission({ documentId: documents[0]?.id ?? null })
  await live(page, '/')
  await rest(page)
  await button(page, 'Te espera una cosa').click()
  await expect(tray(page)).toBeVisible()
  await check(page, 'te-esperan', { isOffice: true })
  await page.keyboard.press('Escape')
  await button(page, 'Parar agentes').click()
  await check(page, 'parar', { isOffice: true })
  await page.keyboard.press('Escape')

  await live(page, `/?ver=approval:${approvalId}`)
  await expect(page.getByText('Podemos pasar el martes')).toBeVisible()
  await check(page, 'aprobacion-mesa', { isOffice: true })
  await live(page, `/lista?ver=agent:${CARE.id}`)
  await expect(page.getByText('Te espera a ti')).toBeVisible()
  await check(page, 'ficha')
  await live(page, `/aprobaciones/${approvalId}`)
  await expect(button(page, 'Aprobar')).toBeVisible()
  await check(page, 'aprobacion')
  await check(page, 'decidir', { shown: button(page, 'Cambiar el texto') })
  await button(page, 'Cambiar el texto').click()
  await check(page, 'cambiar', { shown: button(page, 'Guardar el cambio') })
  await button(page, 'Dejarlo como estaba').click()
  await button(page, 'Rechazar').click()
  await button(page, 'Rechazar').click()
  await expect(page.getByText(/Escribe por qué/)).toBeVisible()
  await check(page, 'rechazar', { shown: button(page, 'Volver') })
  await live(page, `/tareas/${taskId}`)
  await expect(page.getByText('Permisos que ha pedido')).toBeVisible()
  await page.getByText('Ver quién hizo qué en esta tarea').click()
  await check(page, 'tarea')
  const irene = await enter(browser, 'irene.vidal')
  await live(irene, `/aprobaciones/${approvalId}`)
  await expect(irene.getByText('No te toca decidirlo a ti')).toBeVisible()
  await check(irene, 'solo-leer')
  await irene.context().close()

  await api(page, 'POST', '/api/halts', {
    scope: { type: 'agent', id: CARE.id },
    halted: true,
    reason: 'Contesta sin mirar la garantía',
  })
  await api(page, 'POST', '/api/halts', {
    scope: { type: 'organization' },
    halted: true,
    reason: null,
  })
  await live(page, '/lista')
  await button(page, /^Parar agentes/).click()
  await expect(page.getByText('«Contesta sin mirar la garantía»')).toBeVisible()
  await check(page, 'parados')
  await button(page, 'Poner en marcha a todos los agentes').click()
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await check(page, 'reanudar')
})
