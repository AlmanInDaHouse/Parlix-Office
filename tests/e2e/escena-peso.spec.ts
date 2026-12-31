import { execFile } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gzipSync } from 'node:zlib'
import { expect, test } from '@playwright/test'

const run = promisify(execFile)
const MEGA = 1024 * 1024
/** What is already compressed is not compressed again on its way. */
const PACKED = /\.(webp|png|jpe?g|avif|ktx2|woff2|glb)$/

interface Stats {
  frames: number
  calls: number
  triangles: number
}

interface Chunk {
  file: string
  imports?: string[]
  css?: string[]
  assets?: string[]
}

test('la primera carga de la escena, con sus texturas, pesa menos de 8 MB', async () => {
  test.setTimeout(240_000)
  const out = test.info().outputPath('web')
  await run(
    process.execPath,
    ['node_modules/vite/bin/vite.js', 'build', '--manifest', '--outDir', out, '--emptyOutDir'],
    { cwd: 'apps/web' },
  )
  const manifest = JSON.parse(readFileSync(join(out, '.vite/manifest.json'), 'utf8')) as Record<
    string,
    Chunk
  >
  const needed = new Set<string>(['index.html'])
  const add = (key: string) => {
    const chunk = manifest[key]
    if (!chunk || needed.has(chunk.file)) return
    for (const file of [chunk.file, ...(chunk.css ?? []), ...(chunk.assets ?? [])]) needed.add(file)
    for (const next of chunk.imports ?? []) add(next)
  }
  add('index.html')
  add('src/office3d/OfficeCanvas.tsx')

  const files = [...needed].map((file) => {
    const path = join(out, file)
    const size = statSync(path).size
    return { file, size, sent: PACKED.test(file) ? size : gzipSync(readFileSync(path)).length }
  })
  const total = files.reduce((sum, { size }) => sum + size, 0)
  const sent = files.reduce((sum, { sent }) => sum + sent, 0)
  const list = files
    .sort((a, b) => b.size - a.size)
    .slice(0, 12)
    .map(
      ({ file, size, sent }) =>
        `  ${(size / 1024).toFixed(0)} kB (${(sent / 1024).toFixed(0)} kB)  ${file}`,
    )
  console.info(
    `Primera carga de la escena: ${(total / MEGA).toFixed(2)} MB; comprimida, ${(sent / MEGA).toFixed(2)} MB\n${list.join('\n')}`,
  )
  expect(files.filter(({ file }) => PACKED.test(file) && !file.endsWith('woff2'))).not.toEqual([])
  expect(total).toBeLessThan(8 * MEGA)

  // The lab brings the sample company with it: none of that can reach the product.
  const code = (readdirSync(out, { recursive: true }) as string[])
    .filter((file) => file.endsWith('.js'))
    .map((file) => readFileSync(join(out, file), 'utf8'))
  expect(code.some((text) => text.includes('Hotel Miramar') || text.includes('Brisa Norte'))).toBe(
    false,
  )
})

test('300 objetos y 30 agentes andando se dibujan en menos de 120 llamadas', async ({ page }) => {
  await page.goto('/lab?escena=carga&mueve=30&limpio=si')
  const stats = () =>
    page.evaluate(
      () => (window as unknown as { officeSceneStats?: Stats }).officeSceneStats ?? { frames: 0 },
    ) as Promise<Stats>
  // Shadows are only drawn again while somebody moves: those are the frames with the most calls.
  await expect.poll(async () => (await stats()).frames, { timeout: 40_000 }).toBeGreaterThan(60)
  const { calls, triangles } = await stats()
  console.info(
    `Escena de carga, andando: ${calls} llamadas y ${triangles.toLocaleString('es')} triángulos por fotograma`,
  )
  expect(calls).toBeGreaterThan(40)
  expect(calls).toBeLessThan(120)
})
