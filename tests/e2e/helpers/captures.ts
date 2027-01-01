import type { Page } from '@playwright/test'

const SCREENS = { movil: { width: 390, height: 844 }, escritorio: { width: 1440, height: 900 } }

/**
 * Leaves four pictures of a page in .capturas/: phone and desktop, light and dark. They are there to
 * be looked at, not compared: whoever changes a screen opens them before calling it done.
 */
export async function captureEverywhere(page: Page, name: string, settle?: () => Promise<unknown>) {
  for (const [device, size] of Object.entries(SCREENS)) {
    for (const theme of ['claro', 'oscuro'] as const) {
      await page.setViewportSize(size)
      await page.emulateMedia({ colorScheme: theme === 'claro' ? 'light' : 'dark' })
      await settle?.()
      await page.screenshot({ path: `.capturas/${name}-${device}-${theme}.png` })
    }
  }
}

/** Until nothing else moves. The model says how many times it has been drawn; the boxes before, no. */
export async function rest(page: Page) {
  const drawn = () =>
    page.evaluate(() => {
      const { officeSceneStats } = window as { officeSceneStats?: { frames: number } }
      return officeSceneStats?.frames ?? 1
    })
  let [before, now] = [-1, await drawn()]
  while (now === 0 || now !== before) {
    before = now
    await page.waitForTimeout(600)
    now = await drawn()
  }
}
