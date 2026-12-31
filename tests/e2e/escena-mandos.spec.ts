import { expect, type Page, test } from '@playwright/test'

type Probe = Map<string, { x: number; z: number; moving: boolean }>
type Debug = { officeSceneStats: { frames: number }; officeSceneProbe: Probe }

// A busy computer is not a bug: a test that passes does not take any longer because of this.
test.describe.configure({ timeout: 90_000 })

const frames = (page: Page) =>
  page.evaluate(() => (window as unknown as Debug).officeSceneStats?.frames ?? 0)

/** Waits until nothing has been drawn for a while, and says how many frames there have been. */
async function rest(page: Page, quietMs = 600) {
  let [before, now] = [-1, await frames(page)]
  while (now === 0 || now !== before) {
    before = now
    await page.waitForTimeout(quietMs)
    now = await frames(page)
  }
  return now
}

async function open(page: Page, address: string) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
  await page.goto(address)
  await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
  await rest(page)
  return errors
}

/** Every agent has its bubble, and the tail of the bubble ends at its head. */
const headOf = (page: Page, name: string) =>
  page.getByRole('button', { name: new RegExp(`^${name}:`) }).evaluate((node) => {
    const { left, bottom } = node.getBoundingClientRect()
    const read = (property: string) => Number.parseFloat(node.style.getPropertyValue(property))
    return { x: left + read('--office-tail'), y: bottom + read('--office-stem') }
  })
const between = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y)

/** How many pixels a metre takes, as the scene says it. */
const scaleOf = async (page: Page) =>
  Number.parseFloat((await page.getByTitle('Un metro mide').innerText()).replace(',', '.'))

const chosen = (page: Page) => page.getByTestId('elegido')
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

/** All over the model, without a pattern but always the same points. */
const POINTS = Array.from({ length: 600 }, (_, i) => ({
  x: 330 + 1100 * (((i + 1) * 0.75488) % 1),
  y: 150 + 710 * (((i + 1) * 0.56984) % 1),
}))
/** Here there is only the mat. */
const NOWHERE = { x: 420, y: 860 }

/** Where to press to choose something of that kind. */
async function findOne(page: Page, kind: string) {
  for (const point of POINTS) {
    await page.mouse.click(point.x, point.y)
    if ((await chosen(page).textContent())?.startsWith(kind)) return point
  }
  throw new Error(`En la maqueta no se ve nada de tipo «${kind}»`)
}

/** The model without the panel beside it. */
const MODEL = { x: 272, y: 0, width: 1168, height: 900 }
async function picture(page: Page) {
  await rest(page)
  return page.screenshot({ clip: MODEL })
}

/** How many points of the model are not like in that picture. */
async function changesFrom(page: Page, before: Buffer) {
  const now = await page.screenshot({ clip: MODEL })
  return page.evaluate(
    async (pictures) => {
      const [one, other] = await Promise.all(
        pictures.map(async (picture) => {
          const image = new Image()
          image.src = `data:image/png;base64,${picture}`
          await image.decode()
          const context = new OffscreenCanvas(image.width, image.height).getContext('2d')
          context?.drawImage(image, 0, 0)
          const { data } = context?.getImageData(0, 0, image.width, image.height) ?? {}
          return new Uint32Array(data?.buffer ?? new ArrayBuffer(0))
        }),
      )
      return one?.reduce((count, point, i) => count + Number(point !== other?.[i]), 0)
    },
    [before, now].map((picture) => picture.toString('base64')),
  )
}

/** Two agents of the sample company, near enough to still see both from twice as close. */
const [ONE, OTHER] = ['Orquestador', 'Agente de administración']

test.describe('la oficina se maneja con la mano', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('donde no pasa nada no se dibuja nada', async ({ page }) => {
    const errors = await open(page, '/lab')
    const before = await frames(page)
    await page.waitForTimeout(3000)
    expect(await frames(page)).toBe(before)

    // Something happens, it draws while it happens, and then it rests again.
    await button(page, 'Mover un agente').click()
    await expect.poll(() => frames(page)).toBeGreaterThan(before + 20)
    const after = await rest(page)
    await page.waitForTimeout(3000)
    expect(await frames(page)).toBe(after)
    expect(errors).toEqual([])
  })

  test('en pausa nada se mueve ni se dibuja, y después sigue por donde iba', async ({ page }) => {
    await open(page, '/lab')
    const moving = () =>
      page.evaluate(() =>
        [...(window as unknown as Debug).officeSceneProbe].filter(([, { moving }]) => moving),
      )
    await button(page, 'Mover un agente').click()
    await expect.poll(moving).toHaveLength(1)
    await button(page, 'Pausa').click()
    await button(page, 'Mandar un aviso de una mesa a otra').click()
    const paused = await rest(page)
    const halfway = await moving()
    expect(halfway).toHaveLength(1)
    await page.waitForTimeout(1500)
    expect(await frames(page)).toBe(paused)
    expect(await moving()).toEqual(halfway)

    await button(page, '1×').click()
    await expect.poll(() => frames(page)).toBeGreaterThan(paused + 20)
    // Whoever asks for less movement does not wait for the end of what was going on.
    await button(page, 'Pausa').click()
    await rest(page)
    expect(await moving()).toHaveLength(1)
    await button(page, 'Sí').click()
    await expect.poll(moving).toHaveLength(0)
    // Nor does the light that was crossing the office.
    const still = await rest(page)
    await button(page, '1×').click()
    await page.waitForTimeout(1000)
    expect((await frames(page)) - still).toBeLessThan(10)
  })

  test('arrastrar mueve la maqueta y no elige; pulsar elige y no la mueve', async ({ page }) => {
    await open(page, '/lab')
    const start = await headOf(page, ONE)
    await page.mouse.move(start.x, start.y + 14)
    await page.mouse.down()
    await page.mouse.move(start.x + 90, start.y + 60, { steps: 6 })
    await page.mouse.up()
    await rest(page)
    const moved = await headOf(page, ONE)
    expect(between(moved, { x: start.x + 90, y: start.y + 46 })).toBeLessThan(4)
    await expect(chosen(page)).toHaveText('Nada elegido')

    await page.mouse.click(moved.x, moved.y + 14)
    await expect(chosen(page)).toHaveText(/^Agente: /)
    await rest(page)
    expect(between(await headOf(page, ONE), moved)).toBeLessThan(4)
    // On the mat there is nothing to choose.
    await page.mouse.click(NOWHERE.x, NOWHERE.y)
    await expect(chosen(page)).toHaveText('Nada elegido')
  })

  test('un arrastre que acaba fuera de la ventana no sigue al volver', async ({ page }) => {
    await open(page, '/lab')
    const start = await headOf(page, ONE)
    await page.mouse.move(NOWHERE.x, NOWHERE.y)
    await page.mouse.down()
    await page.mouse.move(NOWHERE.x + 60, NOWHERE.y - 40, { steps: 4 })
    // The button goes up where nobody hears it: what comes next is a mouse with nothing pressed.
    const browser = await page.context().newCDPSession(page)
    for (const x of [700, 900]) {
      await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: 400, buttons: 0 })
    }
    await rest(page)
    const end = await headOf(page, ONE)
    expect(between(end, { x: start.x + 60, y: start.y - 40 })).toBeLessThan(4)
  })

  test('si el navegador quita la gráfica y la devuelve, la oficina vuelve igual', async ({
    page,
  }) => {
    await open(page, '/lab')
    const before = await picture(page)
    await page.evaluate(async () => {
      const card = document.querySelector('canvas')?.getContext('webgl2')
      const taken = card?.getExtension('WEBGL_lose_context')
      taken?.loseContext()
      await new Promise((resolve) => setTimeout(resolve, 500))
      taken?.restoreContext()
    })
    await page.waitForTimeout(1000)
    // Without touching anything: neither black, nor without shadows, nor waiting for somebody to move.
    expect((await picture(page)).equals(before)).toBe(true)
  })

  test('se puede elegir de todo: agentes, personas, equipos, salas y piezas', async ({ page }) => {
    await open(page, '/lab')
    const kinds = ['Agente', 'Equipo', 'Nada elegido', 'Persona', 'Pieza', 'Sala']
    const seen = new Set<string>()
    for (const { x, y } of POINTS) {
      await page.mouse.click(x, y)
      seen.add((await chosen(page).textContent())?.split(':')[0] ?? '')
      if (seen.size === kinds.length) break
    }
    expect([...seen].sort()).toEqual(kinds)
  })

  test('la marca rodea a lo elegido, también después de elegir a una persona', async ({ page }) => {
    await open(page, '/lab')
    const [person, piece] = [await findOne(page, 'Persona'), await findOne(page, 'Pieza')]
    const pictureAfter = async (...presses: { x: number; y: number }[]) => {
      for (const { x, y } of presses) await page.mouse.click(x, y)
      return picture(page)
    }
    const nothing = await pictureAfter(NOWHERE)
    const direct = await pictureAfter(NOWHERE, piece)
    expect(direct.equals(nothing)).toBe(false)
    // The mark of a figure walks with it: the next one cannot start from where that one was.
    expect((await pictureAfter(person, piece)).equals(direct)).toBe(true)

    // And that one is around its feet, not anywhere.
    const { x, y } = await headOf(page, ONE)
    const feet = async (press: { x: number; y: number }) => {
      await page.mouse.click(press.x, press.y)
      await page.mouse.move(NOWHERE.x, NOWHERE.y)
      await rest(page)
      return page.screenshot({ clip: { x: x - 45, y: y + 25, width: 90, height: 80 } })
    }
    const unmarked = await feet(NOWHERE)
    expect((await feet({ x, y: y + 14 })).equals(unmarked)).toBe(false)
  })

  test('lo que ya está elegido al abrir sale marcado', async ({ page }) => {
    await open(page, '/lab')
    await findOne(page, 'Persona')
    const chosenByHand = await picture(page)
    // With the cursor still over them, too.
    await expect(page.locator('.office-name')).toHaveCSS('opacity', '1')
    // The address says what is chosen.
    await open(page, page.url())
    await expect(chosen(page)).toHaveText(/^Persona: /)
    expect((await picture(page)).equals(chosenByHand)).toBe(true)
  })

  test('los carteles van con la maqueta, también después de elegir y de cambiar de tema', async ({
    page,
  }) => {
    await open(page, '/lab')
    await findOne(page, 'Persona')
    await button(page, 'Oscuro').click()
    await rest(page)
    const name = page.locator('.office-name')
    const nameAt = async () => (await name.boundingBox()) ?? { x: 0, y: 0 }
    const before = [await headOf(page, ONE), await headOf(page, OTHER), await nameAt()]
    await page.mouse.move(NOWHERE.x, NOWHERE.y)
    await page.mouse.down()
    await page.mouse.move(NOWHERE.x + 70, NOWHERE.y - 50, { steps: 5 })
    await page.mouse.up()
    await rest(page)
    const after = [await headOf(page, ONE), await headOf(page, OTHER), await nameAt()]
    for (const [i, { x, y }] of before.entries()) {
      expect(between(after[i] ?? { x: 0, y: 0 }, { x: x + 70, y: y - 50 })).toBeLessThan(4)
    }
    await button(page, 'Llevar la cámara a lo elegido').click()
    await rest(page)
    const { x, y, width } = (await name.boundingBox()) ?? { x: 0, y: 0, width: 0 }
    expect(Math.abs(x + width / 2 - 856)).toBeLessThan(width / 2)
    expect(y).toBeGreaterThan(150)
    expect(y).toBeLessThan(450)
  })

  test('si lo elegido deja de estar en la planta, se van su marca y su cartel', async ({
    page,
  }) => {
    await open(page, '/lab')
    await findOne(page, 'Persona')
    await button(page, 'Quitar de la planta lo elegido').click()
    const withoutPerson = await picture(page)
    await expect(page.locator('.office-name')).toHaveCSS('opacity', '0')
    await page.mouse.click(NOWHERE.x, NOWHERE.y)
    expect((await picture(page)).equals(withoutPerson)).toBe(true)

    // An agent without a place is still read aloud, but there is nothing to press on the model.
    const start = await headOf(page, ONE)
    await page.mouse.click(start.x, start.y + 14)
    await button(page, 'Quitar de la planta lo elegido').click()
    await rest(page)
    const agent = page.getByRole('button', { name: new RegExp(`^${ONE}:`) })
    await expect(agent).toHaveCSS('opacity', '0')
    await expect(agent).toHaveCSS('pointer-events', 'none')
  })

  test('la rueda acerca hacia el cursor, y las teclas hacen lo mismo', async ({ page }) => {
    await open(page, '/lab')
    const [one, other] = [await headOf(page, ONE), await headOf(page, OTHER)]
    const scale = await scaleOf(page)
    await page.mouse.move(one.x, one.y)
    await page.mouse.wheel(0, -240)
    await page.mouse.wheel(0, -240)
    await rest(page)
    const closer = [await headOf(page, ONE), await headOf(page, OTHER)] as const
    expect(between(closer[0], one)).toBeLessThan(6)
    const times = between(...closer) / between(one, other)
    expect(times).toBeGreaterThan(1.5)
    // Whoever draws a scale beside the model knows it too.
    expect((await scaleOf(page)) / scale / times).toBeCloseTo(1, 1)

    await page.getByRole('region', { name: /en 3D/ }).focus()
    await page.keyboard.press('0')
    await rest(page)
    expect(between(await headOf(page, ONE), one)).toBeLessThan(2)
    await page.keyboard.press('ArrowRight')
    await rest(page)
    expect((await headOf(page, ONE)).x).toBeLessThan(one.x - 40)
    await page.keyboard.press('+')
    await rest(page)
    expect(between(await headOf(page, ONE), await headOf(page, OTHER))).toBeGreaterThan(
      between(one, other) * 1.2,
    )
  })

  test('no se puede perder la oficina de vista', async ({ page }) => {
    await open(page, '/lab')
    for (const [dx, dy] of [
      [1000, 0],
      [-1000, 0],
      [0, 700],
      [0, -700],
    ] as const) {
      for (let i = 0; i < 6; i++) {
        await page.mouse.move(850 - dx / 2, 450 - dy / 2)
        await page.mouse.down()
        await page.mouse.move(850 + dx / 2, 450 + dy / 2, { steps: 3 })
        await page.mouse.up()
      }
      await rest(page)
      // As far as it goes, a corner of the building is in the middle: one of the sides is the office.
      let found = false
      for (const [x, y] of [
        [856, 450],
        [856, 300],
        [856, 600],
        [700, 450],
        [1012, 450],
      ] as const) {
        await page.mouse.click(x, y)
        found ||= (await chosen(page).textContent()) !== 'Nada elegido'
      }
      expect(found, `hacia ${dx}, ${dy}`).toBe(true)
    }
  })

  test('la cámara va a lo que se le pide y se puede interrumpir', async ({ page }) => {
    await open(page, '/lab')
    const start = await headOf(page, ONE)
    await page.mouse.click(start.x, start.y + 14)
    await button(page, 'Llevar la cámara a lo elegido').click()
    await rest(page)
    // The panel takes 272 pixels: the middle of the model is the middle of the rest. What is there is
    // the floor under the agent, so its head is higher.
    const there = await headOf(page, ONE)
    expect(Math.abs(there.x - 856)).toBeLessThan(6)
    expect(there.y).toBeGreaterThan(220)
    expect(there.y).toBeLessThan(440)

    await page.getByRole('region', { name: /en 3D/ }).focus()
    await page.keyboard.press('0')
    await rest(page)
    const seconds = await page.evaluate(async () => {
      const { officeSceneStats: stats } = window as unknown as Debug
      const plan = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Planta')
      const started = performance.now()
      plan?.click()
      let [last, at] = [stats.frames, started]
      while (performance.now() - at < 200) {
        await new Promise(requestAnimationFrame)
        if (stats.frames !== last) [last, at] = [stats.frames, performance.now()]
      }
      return (at - started) / 1000
    })
    expect(seconds).toBeGreaterThan(0.45)
    expect(seconds).toBeLessThan(1)

    // Half way through, it changes its mind.
    await button(page, 'Maqueta').click()
    await page.waitForTimeout(250)
    await button(page, 'Planta').click()
    await page.waitForTimeout(150)
    await button(page, 'Maqueta').click()
    await rest(page)
    expect(between(await headOf(page, ONE), start)).toBeLessThan(2)
  })

  test('un aviso cruza la oficina una sola vez', async ({ page }) => {
    await open(page, '/lab')
    const before = await frames(page)
    await button(page, 'Mandar un aviso de una mesa a otra').click()
    await expect.poll(() => frames(page)).toBeGreaterThan(before + 30)
    const after = await rest(page)
    // The list still has the same signal in it when something else changes.
    await page.mouse.click(NOWHERE.x, NOWHERE.y)
    await page.mouse.click(860, 420)
    expect((await rest(page)) - after).toBeLessThan(20)
  })

  test('un aviso que ya se vio no se repite al salir y volver a entrar', async ({ page }) => {
    await open(page, '/lab')
    await button(page, 'Mandar un aviso de una mesa a otra').click()
    await rest(page)
    await button(page, 'Salir de la oficina y volver a entrar').click()
    const back = await frames(page)
    // Crossing the office takes more than a hundred frames; coming in, a few.
    expect((await rest(page)) - back).toBeLessThan(40)
  })

  test('lo que pasó con la pestaña oculta no sale de golpe al volver', async ({ page }) => {
    await open(page, '/lab')
    // Behind another tab the browser asks for no frames, and everything else goes on.
    await page.evaluate(() => {
      const ask = window.requestAnimationFrame.bind(window)
      const waiting: FrameRequestCallback[] = []
      window.requestAnimationFrame = (draw) => waiting.push(draw)
      const comeBack = () => {
        window.requestAnimationFrame = ask
        for (const draw of waiting) ask(draw)
      }
      Object.assign(window, { comeBack })
    })
    const signal = button(page, 'Mandar un aviso de una mesa a otra')
    for (let i = 0; i < 5; i++) await signal.dispatchEvent('click')
    await page.waitForTimeout(4500)
    const before = await frames(page)
    await page.evaluate(() => (window as unknown as { comeBack: () => void }).comeBack())
    expect((await rest(page)) - before).toBeLessThan(40)
  })

  test('con movimiento reducido un aviso no viaja: está, y luego no está', async ({ page }) => {
    await open(page, '/lab?quieto=si')
    const [empty, before] = [await picture(page), await frames(page)]
    await button(page, 'Mandar un aviso de una mesa a otra').click()
    // The whole line, from one desk to the other, and not only where it starts.
    await expect.poll(() => changesFrom(page, empty)).toBeGreaterThan(500)
    await expect.poll(() => changesFrom(page, empty)).toBe(0)
    const drawn = (await rest(page)) - before
    expect(drawn).toBeGreaterThan(1)
    expect(drawn).toBeLessThan(20)
  })

  test('con movimiento reducido nada se desplaza', async ({ page }) => {
    await open(page, '/lab?quieto=si')
    await page.evaluate(() => {
      const places = new Map<string, Set<string>>()
      const look = () => {
        for (const [id, { x, z, moving }] of (window as unknown as Debug).officeSceneProbe) {
          const seen = places.get(id) ?? new Set()
          places.set(id, seen.add(moving ? 'en marcha' : `${x.toFixed(2)} ${z.toFixed(2)}`))
        }
        requestAnimationFrame(look)
      }
      look()
      Object.assign(window, { places })
    })
    for (let i = 0; i < 4; i++) await button(page, 'Mover un agente').click()
    await rest(page)
    const places = await page.evaluate(() =>
      [...(window as unknown as { places: Map<string, Set<string>> }).places.values()].map(
        (seen) => [...seen],
      ),
    )
    expect(places.some((seen) => seen.length > 1)).toBe(true)
    // At its desk, or already where it was going: never in between.
    for (const seen of places) {
      expect(seen).not.toContain('en marcha')
      expect(seen.length).toBeLessThanOrEqual(3)
    }
  })

  test('cada agente dice cómo está también a quien no ve la pantalla', async ({ page }) => {
    await open(page, '/lab?escena=estados')
    for (const name of [
      'Libre: libre',
      'Trabaja: trabajando',
      'Va lento: trabajando, va lento',
      'Pide permiso: esperando aprobación',
      'Espera: esperando a una persona',
      'Atascado: atascado',
      'Sin presupuesto: parado por presupuesto',
      'Ha terminado: terminado',
      'Parado: parado por una persona',
    ]) {
      await expect(page.getByRole('button', { name: new RegExp(`^${name}`) })).toHaveCount(1)
    }
    // Also the ones that are out of the picture, and going to them brings them into it.
    await page.mouse.move(700, 300)
    for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -240)
    await rest(page)
    const far = page.getByRole('button', { name: /^Parado: / })
    await expect(far).toHaveCSS('opacity', '0')
    await far.focus()
    await rest(page)
    await expect(far).toHaveCSS('opacity', '1')
  })
})

test.describe('con los dedos', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('dos dedos acercan y uno arrastra', async ({ page }) => {
    await open(page, '/lab?limpio=si')
    const touch = await page.context().newCDPSession(page)
    const send = (type: string, points: [number, number][]) =>
      touch.send('Input.dispatchTouchEvent', {
        type: type as 'touchStart',
        touchPoints: points.map(([x, y], id) => ({ x, y, id })),
      })
    const apart = async () => between(await headOf(page, ONE), await headOf(page, OTHER))
    const before = await apart()
    await send('touchStart', [
      [160, 420],
      [230, 420],
    ])
    for (let i = 1; i <= 6; i++) {
      await send('touchMove', [
        [160 - i * 8, 420],
        [230 + i * 8, 420],
      ])
    }
    await send('touchEnd', [])
    await rest(page)
    expect(await apart()).toBeGreaterThan(before * 1.5)

    const start = await headOf(page, ONE)
    await send('touchStart', [[200, 500]])
    for (let i = 1; i <= 6; i++) await send('touchMove', [[200, 500 + i * 10]])
    await send('touchEnd', [])
    await rest(page)
    const end = await headOf(page, ONE)
    expect(Math.abs(end.y - start.y)).toBeGreaterThan(35)
    // Nothing else moves: neither the page nor its zoom.
    expect(await page.evaluate(() => [scrollY, visualViewport?.scale])).toEqual([0, 1])
  })

  test('los carteles son lo bastante grandes para el dedo, también los pequeños', async ({
    page,
  }) => {
    await open(page, '/lab?escena=carga&limpio=si')
    const sizes = await page.locator('button.office-tag:not([data-is-away])').evaluateAll((all) =>
      all.map((node) => {
        const { width, height } = node.getBoundingClientRect()
        return Math.min(width, height)
      }),
    )
    expect(sizes.length).toBeGreaterThan(5)
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(24)
  })
})
