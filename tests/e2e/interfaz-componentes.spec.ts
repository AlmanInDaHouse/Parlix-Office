import { expect, type Page, test } from '@playwright/test'

const focused = (page: Page) => page.locator(':focus')

/** How much of what has the keyboard is in sight, from 0 to 1: something may be on top of it. */
const inSight = (page: Page) =>
  page.evaluate(() => {
    const node = document.activeElement
    if (!node) return 0
    const { left, top, width, height } = node.getBoundingClientRect()
    const parts = [0.1, 0.5, 0.9]
    const points = parts.flatMap((x) => parts.map((y) => [left + width * x, top + height * y]))
    const seen = points.filter(([x = 0, y = 0]) => node.contains(document.elementFromPoint(x, y)))
    return seen.length / points.length
  })

test.use({ viewport: { width: 1440, height: 900 } })
test.beforeEach(async ({ page }) => {
  await page.goto('/componentes')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
})

test('un diálogo se queda con el teclado y lo devuelve al cerrarse', async ({ page }) => {
  const opener = page.getByRole('button', { name: 'Guardar versión con nota' })
  await opener.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Guardar versión' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel('Nota')).toBeFocused()

  // The cross goes up and to the right, whole, and level with the title.
  const [box, cross, title] = await Promise.all([
    dialog.boundingBox(),
    dialog.getByRole('button', { name: 'Cerrar' }).boundingBox(),
    dialog.getByRole('heading').boundingBox(),
  ])
  if (!box || !cross || !title) throw new Error('El diálogo no está a la vista')
  expect(cross.x + cross.width).toBeLessThanOrEqual(box.x + box.width)
  expect(cross.x).toBeGreaterThan(box.x + box.width - 80)
  expect(cross.y).toBeGreaterThanOrEqual(box.y)
  expect(cross.y).toBeLessThan(title.y + title.height)

  // All the way round, and once more. Between the last stop and the first one the browser goes
  // through its own bar, and then nothing of the page has the keyboard.
  const stops = new Set<string>()
  for (let i = 0; i < 9; i++) {
    await page.keyboard.press('Tab')
    const stop = await page.evaluate(() => {
      const node = document.activeElement as HTMLInputElement | HTMLButtonElement | null
      if (!node || node.matches('body, dialog')) return null
      const name = node.labels?.[0]?.textContent ?? node.ariaLabel ?? node.textContent
      return node.closest('dialog') ? name : `fuera: ${name}`
    })
    if (stop !== null) stops.add(stop)
  }
  expect([...stops].sort()).toEqual([
    'Cerrar',
    'Guardar versión',
    'Nota (opcional)',
    'Seguir editando',
  ])
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(opener).toBeFocused()

  // A form inside of it is sent with Enter, like any other, and with the button of its foot.
  await opener.click()
  await page.keyboard.type('Ventas al fondo')
  await page.keyboard.press('Enter')
  await expect(dialog).toBeHidden()
  await expect(page.getByTestId('respuesta')).toHaveText('Guardada: Ventas al fondo')
  await opener.click()
  await dialog.getByRole('button', { name: 'Guardar versión' }).click()
  await expect(page.getByTestId('respuesta')).toHaveText('Guardada:')

  await opener.click()
  await dialog.getByRole('button', { name: 'Cerrar' }).click()
  await expect(dialog).toBeHidden()
  await expect(opener).toBeFocused()
})

test('una pregunta empieza por la respuesta que no rompe nada', async ({ page }) => {
  const opener = page.getByRole('button', { name: 'Borrar una sala' })
  await opener.click()
  const question = page.getByRole('alertdialog', { name: '¿Borrar «Cocina y descanso»?' })
  await expect(question.getByRole('button', { name: 'Dejarla como está' })).toBeFocused()
  await expect(question).toHaveAccessibleDescription(/Los muebles/)
  await page.keyboard.press('Escape')
  await expect(question).toBeHidden()
  await expect(page.getByTestId('respuesta')).toHaveText('Se queda')
  await opener.click()
  // It takes as long as we want it to.
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 60_000))
  await question.getByRole('button', { name: 'Borrar la sala' }).click()
  await expect(question.getByRole('button', { name: 'Borrando…' })).toBeVisible()
  // Whoever could say no now would believe that it has been stopped.
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  for (const name of ['Dejarla como está', 'Cerrar']) {
    const no = question.getByRole('button', { name })
    await expect(no).toBeDisabled()
    await no.click({ force: true })
  }
  await expect(question.getByRole('button', { name: 'Borrando…' })).toBeVisible()
  await expect(page.getByTestId('respuesta')).toHaveText('Se queda')
  await page.clock.runFor(1000)
  await expect(page.getByTestId('respuesta')).toHaveText('Borrada')
  await expect(question).toBeHidden()
  await expect(opener).toBeFocused()
})

test('un menú se maneja con las flechas y devuelve el teclado a su botón', async ({ page }) => {
  const button = page.getByRole('button', { name: 'Más acciones', exact: true })
  await button.focus()
  await page.keyboard.press('ArrowDown')
  await expect(focused(page)).toHaveText('Duplicar')
  await page.keyboard.press('ArrowDown')
  await expect(focused(page)).toHaveText('Girar 90°')
  await page.keyboard.press('End')
  await expect(focused(page)).toHaveText('Borrar…')
  await page.keyboard.press('ArrowDown')
  await expect(focused(page)).toHaveText('Duplicar')
  await page.keyboard.press('Escape')
  await expect(page.locator(':popover-open')).toHaveCount(0)
  await expect(button).toBeFocused()

  // It opens next to its button, and not over it.
  await page.keyboard.press('Enter')
  const [own, list] = [
    await button.boundingBox(),
    await page.locator(':popover-open').boundingBox(),
  ]
  expect(list?.y).toBeGreaterThanOrEqual((own?.y ?? 0) + (own?.height ?? 0))
  expect(list?.y).toBeLessThan((own?.y ?? 0) + (own?.height ?? 0) + 12)
  await page.mouse.click(5, 5)
  await expect(page.locator(':popover-open')).toHaveCount(0)

  // What it opens gives the keyboard back to the button too, and not to an item that is gone.
  // The arrows also work once it is open.
  await button.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await expect(focused(page)).toHaveText('Duplicar')
  await page.keyboard.press('Escape')

  await button.click()
  await page.getByRole('button', { name: 'Borrar…' }).click()
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await expect(page.locator(':popover-open')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(button).toBeFocused()
})

test('un panel abierto con el teclado lo recibe, y no para lo demás', async ({ page }) => {
  const row = page.getByRole('button', { name: 'Abrir la sala de reuniones' })
  await row.focus()
  await page.keyboard.press('Enter')
  const panel = page.getByRole('region', { name: 'Sala de reuniones' })
  await expect(panel.getByRole('heading')).toBeFocused()
  // What does not fit is reached with the arrows, without looking for anything first.
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => panel.evaluate((node) => node.scrollTop)).toBeGreaterThan(0)

  // The first Escape is for the menu that is open inside, and the second one for the panel.
  await panel.getByRole('button', { name: 'Más de esta sala' }).focus()
  await page.keyboard.press('ArrowDown')
  await expect(focused(page)).toHaveText('Cambiar el nombre')
  await page.keyboard.press('Escape')
  await expect(page.locator(':popover-open')).toHaveCount(0)
  await expect(panel).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(row).toBeFocused()

  // Whoever has gone on to something else meanwhile stays there.
  await page.keyboard.press('Enter')
  const elsewhere = page.getByRole('button', { name: 'Más acciones', exact: true })
  await elsewhere.focus()
  await panel.getByRole('button', { name: 'Cerrar' }).evaluate((node: HTMLElement) => node.click())
  await expect(panel).toBeHidden()
  await expect(elsewhere).toBeFocused()
})

for (const [where, open, no, yes] of [
  ['dentro de él', ['Juntarla con la cocina'], 'Dejarlas como están', 'Juntarlas'],
  ['fuera de él', ['Más de esta sala', 'Borrar la sala…'], 'Dejarla', 'Borrar la sala'],
] as const) {
  test(`si un panel se va con su pregunta, puesta ${where}, el teclado vuelve`, async ({
    page,
  }) => {
    const row = page.getByRole('button', { name: 'Abrir la sala de reuniones' })
    await row.focus()
    await page.keyboard.press('Enter')
    const panel = page.getByRole('region', { name: 'Sala de reuniones' })
    const question = page.getByRole('alertdialog')
    const ask = async () => {
      for (const name of open) {
        await panel.getByRole('button', { name, exact: true }).focus()
        await page.keyboard.press('Enter')
      }
    }
    // Escape is also a no, and it is only for the question.
    for (const key of ['Enter', 'Escape']) {
      await ask()
      await expect(question.getByRole('button', { name: no, exact: true })).toBeFocused()
      await page.keyboard.press(key)
      await expect(question).toBeHidden()
      await expect(panel.getByRole('button', { name: open[0], exact: true })).toBeFocused()
    }

    await ask()
    await question.getByRole('button', { name: yes, exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(panel).toBeHidden()
    await expect(row).toBeFocused()
  })
}

test('en un panel que no cabe, nada tapa lo que tiene el teclado', async ({ page }) => {
  await page.getByRole('button', { name: 'Abrir la sala de reuniones' }).focus()
  await page.keyboard.press('Enter')
  const panel = page.getByRole('region', { name: 'Sala de reuniones' })
  await expect(panel.getByRole('heading')).toBeFocused()
  for (const key of ['Tab', 'Shift+Tab']) {
    const stops: (string | null)[] = []
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press(key)
      const name = await focused(page).evaluate((node) => node.ariaLabel ?? node.textContent)
      expect(await inSight(page), `${key}: ${name}`).toBe(1)
      stops.push(name)
    }
    if (key === 'Tab') {
      expect(stops).toEqual([
        'Cerrar',
        'Cambiar el suelo',
        'Juntarla con la cocina',
        'Ver en la oficina',
        'Más de esta sala',
      ])
    }
    await page.keyboard.press('Tab')
  }
})

test('el nombre de un botón de dibujo se lee entero, también en una esquina', async ({ page }) => {
  // It is against the edge of a box that cuts whatever sticks out.
  const button = page.getByRole('button', { name: 'Ver la planta desde arriba' })
  const name = page.getByText('Ver la planta desde arriba', { exact: true })
  await button.hover()
  await expect(name).toBeInViewport({ ratio: 1 })
  expect(
    await button.evaluate(({ parentElement: box }) => box && box.scrollWidth > box.clientWidth),
  ).toBe(false)

  // And now against the lower edge of the window: there is no room under it.
  await page.mouse.move(0, 0)
  await page.setViewportSize({ width: 1440, height: 300 })
  await button.evaluate((node) => node.scrollIntoView({ block: 'end' }))
  await button.hover()
  await expect(name).toBeInViewport({ ratio: 1 })
  const [drawing, tag] = [await button.boundingBox(), await name.boundingBox()]
  if (!drawing || !tag) throw new Error('No están a la vista')
  expect(tag.y + tag.height, 'no tapa el dibujo').toBeLessThanOrEqual(drawing.y)
})

test('las respuestas de una pregunta son una sola parada, y se eligen con las flechas', async ({
  page,
}) => {
  const group = page.getByRole('group', { name: 'Vista' })
  await group.getByRole('radio', { checked: true }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(group.getByRole('radio', { name: 'Planta' })).toBeChecked()
  await expect(group.getByRole('radio', { name: 'Planta' })).toBeFocused()
  // Backwards, because it is on the last one: forwards it would also leave if each were on its own.
  await page.keyboard.press('Shift+Tab')
  await expect(group.locator(':focus')).toHaveCount(0)
  await page.keyboard.press('Tab')
  await expect(group.getByRole('radio', { name: 'Planta' })).toBeFocused()
})

test('nada recibe el teclado sin que se vea', async ({ page }) => {
  const seen = new Set<string>()
  for (let i = 0; i < 200; i++) {
    await page.keyboard.press('Tab')
    const stop = await page.evaluate(() => {
      const node = document.activeElement
      if (!node || node === document.body) return null
      const box = node.getBoundingClientRect()
      // The answers of a question are drawn by their cell, and so is the ring around them.
      const isSeen =
        [node, node.parentElement as Element].some((drawn) => {
          const { outlineStyle, outlineWidth } = getComputedStyle(drawn)
          return outlineStyle !== 'none' && Number.parseFloat(outlineWidth) >= 2
        }) &&
        box.width > 0 &&
        box.top < innerHeight &&
        box.bottom > 0
      return { name: `${node.tagName} ${node.id} ${node.textContent}`, isSeen }
    })
    if (!stop) break
    expect(stop.isSeen, `se ve dónde está el teclado en ${stop.name}`).toBe(true)
    expect(await inSight(page), `nada tapa ${stop.name}`).toBeGreaterThan(0)
    seen.add(stop.name)
  }
  expect(seen.size).toBeGreaterThan(30)
})
