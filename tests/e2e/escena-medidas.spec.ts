import { test } from '@playwright/test'

interface Stats {
  frames: number
  calls: number
  triangles: number
}

const LOAD = '/lab?escena=carga&mueve=30&limpio=si'
const SAMPLE = '/lab?mueve=6&limpio=si'
const STILL = '/lab?escena=carga&limpio=si'

/**
 * How fast this computer draws the office of the brief: 30 agents and 300 objects, everybody moving.
 * A number that depends on what else is running is not a test, so it only measures when it is asked:
 * MEDIR=1 pnpm e2e escena-medidas
 */
test.describe('medidas de este equipo', () => {
  test.skip(!process.env.MEDIR, 'Solo mide cuando se le pide, con MEDIR=1')

  test('El navegador, sin nada que dibujar', async ({ page }) => {
    const rate = await page.evaluate(async () => {
      const started = performance.now()
      let frames = 0
      while (performance.now() - started < 8000) {
        await new Promise(requestAnimationFrame)
        frames++
      }
      return (frames * 1000) / (performance.now() - started)
    })
    console.info(
      `El navegador, sin nada que dibujar: ${rate.toFixed(1)} fps. Más no se puede medir`,
    )
  })

  test('Carga, sin que se mueva nadie', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(STILL)
    await page.waitForTimeout(8000)
    const { opened, drawn, card } = await page.evaluate(async () => {
      const { officeSceneStats: stats } = window as unknown as { officeSceneStats: Stats }
      const opened = stats.frames
      await new Promise((resolve) => setTimeout(resolve, 10_000))
      const context = document.querySelector('canvas')?.getContext('webgl2')
      // `RENDERER` says the same on every computer: the name of the card is in this extension.
      const names = context?.getExtension('WEBGL_debug_renderer_info')
      const card = names && context?.getParameter(names.UNMASKED_RENDERER_WEBGL)
      return { opened, drawn: stats.frames - opened, card }
    })
    console.info(
      `Carga, sin que se mueva nadie: ${drawn} fotogramas en 10 s, tras ${opened} para abrirla. ${card}`,
    )
  })

  for (const [name, address, width, height, density] of [
    ['Carga, 30 a la vez, 1440 × 900', LOAD, 1440, 900, 1],
    ['Carga, 30 a la vez, 1920 × 1080', LOAD, 1920, 1080, 1],
    ['Carga, 30 a la vez, 1440 × 900 al doble de densidad', LOAD, 1440, 900, 2],
    ['Brisa Norte, 6 a la vez, 1440 × 900', SAMPLE, 1440, 900, 1],
    ['Brisa Norte, 6 a la vez, 1920 × 1080', SAMPLE, 1920, 1080, 1],
  ] as const) {
    test(name, async ({ browser }) => {
      test.setTimeout(90_000)
      const context = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor: density,
      })
      const page = await context.newPage()
      await page.goto(address)
      await page.waitForTimeout(8000)
      const result = await page.evaluate(async () => {
        const { officeSceneStats: stats } = window as unknown as { officeSceneStats: Stats }
        const steps: number[] = []
        let [frames, drawnAt] = [stats.frames, performance.now()]
        const [first, started] = [stats.frames, performance.now()]
        while (performance.now() - started < 20_000) {
          const now = await new Promise(requestAnimationFrame)
          if (stats.frames === frames) continue
          steps.push(now - drawnAt)
          ;[frames, drawnAt] = [stats.frames, now]
        }
        const sorted = steps.sort((a, b) => a - b)
        const at = (part: number) => sorted[Math.floor(part * (sorted.length - 1))] ?? 0
        return {
          rate: ((stats.frames - first) * 1000) / (performance.now() - started),
          middle: at(0.5),
          slow: at(0.95),
          worst: at(1),
          calls: stats.calls,
          triangles: stats.triangles,
        }
      })
      await context.close()
      const { rate, middle, slow, worst, calls, triangles } = result
      console.info(
        `${name}: ${rate.toFixed(1)} fps; ${middle.toFixed(1)} ms por fotograma, el 95 % por debajo de ${slow.toFixed(1)} ms, el peor ${worst.toFixed(0)} ms; ${calls} llamadas de dibujo, ${triangles.toLocaleString('es')} triángulos`,
      )
    })
  }
})
