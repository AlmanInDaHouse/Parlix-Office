import { expect, test } from '@playwright/test'

type Debug = { contexts: WebGL2RenderingContext[] }

test('cada pieza tiene su imagen para elegirla de una lista, y al acabar se suelta la gráfica', async ({
  page,
}) => {
  // Browsers only allow a few drawings with the graphics card in each page: they are counted here.
  await page.addInitScript(() => {
    const contexts: WebGL2RenderingContext[] = []
    ;(window as unknown as Debug).contexts = contexts
    const { getContext } = HTMLCanvasElement.prototype
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      ...args: Parameters<typeof getContext>
    ) {
      const context = getContext.apply(this, args)
      if (context instanceof WebGL2RenderingContext && !contexts.includes(context)) {
        contexts.push(context)
      }
      return context
    } as typeof getContext
  })
  const errors: string[] = []
  const fromOutside: string[] = []
  page.on('request', (request) => {
    const { protocol, hostname, href } = new URL(request.url())
    if (/^(https?|wss?):$/.test(protocol) && hostname !== 'localhost') fromOutside.push(href)
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
  await page.goto('/lab?escena=piezas&quieto=si')

  const panel = page.getByRole('complementary', { name: 'Mandos del laboratorio' })
  const pieces = panel.getByRole('listitem')
  await expect(pieces.first()).toBeVisible()
  const count = await pieces.count()
  expect(count).toBeGreaterThan(40)
  await expect(panel.locator('li img')).toHaveCount(count, { timeout: 60_000 })

  const seen = await panel.locator('li').evaluateAll((items) =>
    items.map((item) => {
      const image = item.querySelector('img') as HTMLImageElement
      const [width, height] = [image.naturalWidth, image.naturalHeight]
      const canvas = document.createElement('canvas')
      Object.assign(canvas, { width, height })
      const context = canvas.getContext('2d') as CanvasRenderingContext2D
      context.drawImage(image, 0, 0)
      const { data } = context.getImageData(0, 0, width, height)
      let [solid, border] = [0, 0]
      for (let i = 0; i < width * height; i++) {
        // More than a shadow, which may well go out of the picture.
        if ((data[4 * i + 3] ?? 0) < 128) continue
        solid++
        const [x, y] = [i % width, Math.floor(i / width)]
        if (x === 0 || y === 0 || x === width - 1 || y === height - 1) border++
      }
      return {
        name: item.textContent,
        solid: solid / (width * height),
        border,
        url: canvas.toDataURL(),
      }
    }),
  )
  for (const { name, solid, border } of seen) {
    expect(solid, `${name}: se ve`).toBeGreaterThan(0.02)
    expect(border, `${name}: cabe entera`).toBe(0)
  }
  expect(new Set(seen.map(({ url }) => url)).size, 'no hay dos iguales').toBe(count)

  const inUse = () =>
    page.evaluate(
      () =>
        (window as unknown as Debug).contexts.filter((context) => !context.isContextLost()).length,
    )
  await expect.poll(inUse, { message: 'solo queda la oficina' }).toBe(1)
  expect(errors).toEqual([])
  expect(fromOutside, 'todo sale de casa').toEqual([])
})

// What the pieces say of themselves has its own tests. This is what gets to the screen.
test('una pieza con otro color se ve de ese color, y sin él no cambia', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 })
  const shareOf = async (search: string) => {
    await page.goto(`/lab?limpio=si&escena=piezas&quieto=si&tema=claro&${search}`)
    await page.waitForFunction(
      () =>
        ((window as unknown as { officeSceneStats?: { frames: number } }).officeSceneStats
          ?.frames ?? 0) > 0,
    )
    await page.waitForTimeout(1500)
    const path = test.info().outputPath(`piezas-${search ? 'pintadas' : 'suyas'}.png`)
    const picture = (await page.screenshot({ path })).toString('base64')
    return page.evaluate(async (data) => {
      const image = new Image()
      image.src = `data:image/png;base64,${data}`
      await image.decode()
      const canvas = new OffscreenCanvas(image.width, image.height)
      const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D
      context.drawImage(image, 0, 0)
      const pixels = context.getImageData(0, 0, image.width, image.height).data
      let [red, black] = [0, 0]
      for (let i = 0; i < pixels.length; i += 4) {
        const [r = 0, g = 0, b = 0] = [pixels[i], pixels[i + 1], pixels[i + 2]]
        if (r > 70 && r > 2 * g && r > 2 * b) red++
        if (r + g + b < 12) black++
      }
      return { red: (400 * red) / pixels.length, black: (400 * black) / pixels.length }
    }, picture)
  }
  const [plain, painted] = [await shareOf(''), await shareOf('color=%23c01818')]
  console.info(`Rojo sin pedirlo: ${JSON.stringify(plain)}; pidiéndolo: ${JSON.stringify(painted)}`)
  expect(plain.red, 'sin color, nada sale rojo').toBeLessThan(0.5)
  expect(painted.red, 'con color, sí').toBeGreaterThan(plain.red + 3)
})
