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
