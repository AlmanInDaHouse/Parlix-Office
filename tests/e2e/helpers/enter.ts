import { type FullConfig, request } from '@playwright/test'

/** Enters as Marta through the web, once, and leaves her cookie where every test takes it from. */
export default async function enter({ projects: [project] }: FullConfig) {
  const { baseURL, storageState } = project?.use ?? {}
  if (typeof storageState !== 'string')
    throw new Error('Falta «storageState» en playwright.config.ts')
  const browser = await request.newContext({ baseURL })
  const response = await browser.get('/api/dev/entrar', { maxRedirects: 0 })
  if (response.status() !== 302) throw new Error(`No se ha podido entrar: ${await response.text()}`)
  await browser.storageState({ path: storageState })
  await browser.dispose()
}
