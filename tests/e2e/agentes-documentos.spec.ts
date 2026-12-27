import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

/** What somebody would put in a file to act in the name of whoever opens it. */
const HOSTILE = `window.entro = true
// <!doctype html><script>window.entro = true; document.title = 'dentro'</script>`

test('el original de un documento se descarga, y nunca se abre ni se ejecuta dentro de la web', async ({
  page,
}) => {
  await page.goto('/')
  const { address, title } = await page.evaluate(async (content) => {
    const { organization } = await (await fetch('/api/session')).json()
    const response = await fetch('/api/documents', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-organization-id': organization.id },
      body: JSON.stringify({
        title: 'Página <b>rara</b>.html',
        departmentId: null,
        sensitivity: 'public',
        trusted: false,
        fileName: 'pagina.html',
        format: 'text/plain',
        contentBase64: btoa(content),
      }),
    })
    const { id } = await response.json()
    return {
      address: `/api/documents/${id}/original?organization=${organization.id}`,
      title: document.title,
    }
  }, HOSTILE)

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate((address) => window.location.assign(address), address),
  ])
  expect(download.suggestedFilename()).toMatch(/^Página .*rara.*\.txt$/)
  expect(await readFile(await download.path(), 'utf8')).toBe(HOSTILE)

  // Neither inside a frame nor as one of our own programs, which is what our own address would allow.
  const [, seen] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(async (address) => {
      const frame = document.createElement('iframe')
      frame.src = address
      document.body.append(frame)
      const script = document.createElement('script')
      const ends = new Promise<string>((resolve) => {
        script.onload = () => resolve('se ha ejecutado')
        script.onerror = () => resolve('no se ha dejado')
      })
      script.src = address
      document.head.append(script)
      return { script: await ends, frame: frame.contentDocument?.body?.innerHTML ?? '' }
    }, address),
  ])
  expect(seen).toEqual({ script: 'no se ha dejado', frame: '' })
  expect(await page.evaluate(() => 'entro' in window)).toBe(false)
  expect(await page.title()).toBe(title)
  expect(new URL(page.url()).pathname).not.toContain('/api/')
})
