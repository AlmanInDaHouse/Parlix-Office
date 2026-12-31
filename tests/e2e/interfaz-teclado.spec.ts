import { expect, type Page, test } from '@playwright/test'

/** Who gets the keyboard when what had it goes away. The page is in apps/web/test/bench. */
const bench = async (page: Page, name: string) => {
  await page.goto(`/test/bench/keyboard.html#${name}`)
  await expect(page.getByRole('main')).toBeVisible()
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const press = async (page: Page, name: string) => {
  await button(page, name).focus()
  await page.keyboard.press('Enter')
}
const panel = (page: Page, name: string) => page.getByRole('region', { name, exact: true })

test.use({ viewport: { width: 1440, height: 900 } })

test.describe('al cerrar un panel de una lista que no cabe', () => {
  const list = (page: Page) => page.getByTestId('lista')
  const top = (page: Page) => list(page).evaluate((node) => Math.round(node.scrollTop))
  const wheel = async (page: Page) => {
    await list(page).hover()
    await page.mouse.wheel(0, 1200)
    await expect.poll(() => top(page)).toBeGreaterThan(1000)
    return top(page)
  }

  test('con el ratón, la lista se queda donde estaba', async ({ page }) => {
    await bench(page, 'lista')
    await button(page, 'Sala 2').click()
    const before = await wheel(page)
    await panel(page, 'Sala 2').getByRole('button', { name: 'Cerrar' }).click()
    await expect(panel(page, 'Sala 2')).toBeHidden()
    await expect(button(page, 'Sala 2')).toBeFocused()
    expect(await top(page)).toBe(before)
  })

  test('si el panel se va solo, también', async ({ page }) => {
    await bench(page, 'lista')
    await button(page, 'Sala 2').click()
    await button(page, 'Que la borre otro').click()
    const before = await wheel(page)
    await expect(panel(page, 'Sala 2')).toBeHidden()
    await expect(button(page, 'Sala 2')).toBeFocused()
    expect(await top(page)).toBe(before)
  })

  test('con el teclado se ve la fila de la que salió', async ({ page }) => {
    await bench(page, 'lista')
    await press(page, 'Sala 5')
    await expect(panel(page, 'Sala 5').getByRole('heading')).toBeFocused()
    await wheel(page)
    await page.keyboard.press('Escape')
    await expect(button(page, 'Sala 5')).toBeFocused()
    await expect(button(page, 'Sala 5')).toBeInViewport({ ratio: 1 })
  })

  test('asomarse fuera un momento no cambia adónde se vuelve', async ({ page }) => {
    await bench(page, 'lista')
    await press(page, 'Sala 5')
    await expect(panel(page, 'Sala 5').getByRole('heading')).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(button(page, 'Sala 60')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(panel(page, 'Sala 5').getByRole('button', { name: 'Cerrar' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(button(page, 'Sala 5')).toBeFocused()
  })
})

test('en un panel que no cabe, nada tapa lo que tiene el teclado', async ({ page }) => {
  /** How much of it is in sight, from 0 to 1. */
  const inSight = () =>
    page.evaluate(() => {
      const node = document.activeElement
      if (!node) return 0
      const { left, top, width, height } = node.getBoundingClientRect()
      const parts = [0.05, 0.25, 0.5, 0.75, 0.95]
      const seen = parts.filter((y) =>
        node.contains(document.elementFromPoint(left + width / 2, top + height * y)),
      )
      return seen.length / parts.length
    })
  await bench(page, 'lista')
  for (const [width, height, staysInSight] of [
    [1440, 560, true],
    // The lowest that a page gets on a desk: from here on, it is the whole window that scrolls.
    [1280, 480, true],
    [390, 844, true],
    // Here a title and a foot that stayed in sight would leave no room for what goes between them.
    [390, 500, false],
  ] as const) {
    await page.setViewportSize({ width, height })
    await press(page, 'Sala 1')
    const sheet = panel(page, 'Sala 1')
    await expect(sheet.getByRole('heading')).toBeFocused()
    const size = `${width} × ${height}`
    expect(
      await sheet.locator('header').evaluate((node) => getComputedStyle(node).position),
      size,
    ).toBe(staysInSight ? 'sticky' : 'static')
    // One after the other and all the same, so that each one has to be brought by the browser. Down
    // to the button of the foot, and up to the cross.
    for (const [key, times] of [
      ['Tab', 11],
      ['Shift+Tab', 10],
    ] as const) {
      for (let i = 0; i < times; i++) {
        await page.keyboard.press(key)
        const name = await page.locator(':focus').evaluate((node) => node.textContent)
        expect(await inSight(), `${size}, ${key}: ${name}`).toBe(1)
      }
    }
    await page.keyboard.press('Escape')
    await expect(button(page, 'Sala 1')).toBeFocused()
  }
})

test.describe('al borrar desde un panel, el teclado vuelve a la fila que lo abrió', () => {
  for (const at of ['dentro', 'fuera', 'al-lado', 'en-la-lista', 'componente']) {
    test(`con la pregunta puesta ${at.replaceAll('-', ' ')}`, async ({ page }) => {
      await bench(page, `borrar:${at}`)
      await press(page, 'Abrir la cocina')
      await expect(panel(page, 'Cocina').getByRole('heading')).toBeFocused()
      // Escape is also a no, and it is only for the question.
      for (const no of ['Enter', 'Escape']) {
        await press(page, 'Borrar la sala')
        await expect(button(page, 'Dejarla')).toBeFocused()
        await page.keyboard.press(no)
        await expect(page.getByRole('alertdialog')).toHaveCount(0)
        await expect(button(page, 'Borrar la sala')).toBeFocused()
      }
      await page.keyboard.press('Enter')
      await press(page, 'Sí, borrar')
      await expect(panel(page, 'Cocina')).toBeHidden()
      await expect(button(page, 'Abrir la cocina')).toBeFocused()
    })
  }

  test('también si al decir que sí sale otra pregunta', async ({ page }) => {
    await bench(page, 'borrar:y-otra')
    await press(page, 'Abrir la cocina')
    await press(page, 'Borrar la sala')
    await press(page, 'Sí, borrar')
    await expect(page.getByRole('dialog', { name: '¿Y sus muebles?' })).toBeVisible()
    await expect(button(page, 'Dejarlos ahí')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.locator('dialog')).toHaveCount(0)
    await expect(button(page, 'Abrir la cocina')).toBeFocused()
  })
})

test('si lo que abrió un diálogo ya no está, o se apaga, lo recibe lo que hay alrededor', async ({
  page,
}) => {
  await bench(page, 'filas')
  await press(page, 'Borrar Archivo')
  await press(page, 'Sí, borrar')
  await expect(button(page, 'Borrar Archivo')).toHaveCount(0)
  await expect(page.getByRole('main')).toBeFocused()

  await press(page, 'Guardar')
  await press(page, 'Guardar versión')
  await expect(button(page, 'Guardar')).toBeDisabled()
  await expect(page.getByRole('main')).toBeFocused()
})

for (const [where, open, role] of [
  ['un panel', 'Escribir en un panel', 'region'],
  ['un diálogo', 'Escribir en un diálogo', 'dialog'],
] as const) {
  test(`lo escrito en ${where} no se pierde por un Escape`, async ({ page }) => {
    await bench(page, 'escribir')
    const sheet = page.getByRole(role, { name: /La cocina|Sala nueva/ })
    const question = page.getByRole('alertdialog', { name: '¿Cerrar sin guardar?' })
    await press(page, open)
    // A search is not something that can be lost.
    await sheet.getByLabel('Buscar').fill('mesa')
    await sheet.getByRole('button', { name: 'Cerrar' }).click()
    await expect(sheet).toHaveCount(0)

    await press(page, open)
    const field = sheet.getByLabel('Nombre')
    await field.fill('Cocina nueva')
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Escape')
      await expect(question.getByRole('button', { name: 'Seguir escribiendo' })).toBeFocused()
      // The second one is a no: it breaks nothing.
      await page.keyboard.press('Escape')
      await expect(question).toHaveCount(0)
      await expect(field).toBeFocused()
      await expect(field).toHaveValue('Cocina nueva')
    }
    await sheet.getByRole('button', { name: 'Cerrar' }).click()
    await question.getByRole('button', { name: 'Cerrar sin guardar' }).click()
    await expect(sheet).toHaveCount(0)
    await expect(button(page, open)).toBeFocused()
  })
}

test('escribir en el buscador de un diálogo cierra su panel, y se sigue escribiendo', async ({
  page,
}) => {
  await bench(page, 'elegir')
  await button(page, 'Poner un mueble').click()
  await button(page, 'Mesa').click()
  await button(page, 'Girar 90°').click()
  await page.getByLabel('Buscar').click()
  await page.keyboard.type('silla', { delay: 40 })
  await expect(page.getByLabel('Buscar')).toHaveValue('silla')
  await expect(panel(page, 'Mesa')).toHaveCount(0)

  // Escape closes the panel first, although there is a dialog around it.
  await button(page, 'Silla').focus()
  await page.keyboard.press('Enter')
  await expect(panel(page, 'Silla').getByRole('heading')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(panel(page, 'Silla')).toHaveCount(0)
  await expect(button(page, 'Silla')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog')).toHaveCount(0)
  await expect(button(page, 'Poner un mueble')).toBeFocused()
})

test('lo que pasa mientras hay un diálogo abierto se dice dentro de él', async ({ page }) => {
  await bench(page, 'oir')
  const said = page.locator('[aria-live="polite"]')
  await press(page, 'Antes')
  await expect(said).toHaveText('Antes ha terminado.')
  await press(page, 'Abrir un diálogo')
  const inside = page.getByRole('dialog').locator('[aria-live="polite"]')
  await press(page, 'Mientras')
  // Nothing outside of it can be heard. And what was said before it opened is already old.
  await expect(inside).toHaveText('Mientras ha terminado.')
})
