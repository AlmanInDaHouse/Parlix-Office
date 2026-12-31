import { randomUUID } from 'node:crypto'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { openDiskStorage, openMemoryStorage } from '../../src/ports/storage.ts'

const root = await mkdtemp(join(tmpdir(), 'parlix-storage-'))
afterAll(() => rm(root, { recursive: true, force: true }))

const [ours, theirs] = [randomUUID(), randomUUID()]
const bytes = (text: string) => new TextEncoder().encode(text)
const text = (content: Uint8Array | null) => content && new TextDecoder().decode(content)

describe.each([
  ['on disk', () => openDiskStorage(join(root, randomUUID()))],
  ['in memory', openMemoryStorage],
])('the files, %s', (_where, open) => {
  it('come back as they were kept, with a name that nobody chooses', async () => {
    const storage = open()
    const content = new Uint8Array([0, 255, 10, 13, 128])
    const [one, other] = [await storage.put(ours, content), await storage.put(ours, content)]
    expect(one).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
    expect(other).not.toBe(one)
    expect([...((await storage.get(ours, one)) ?? [])]).toEqual([...content])
  })

  it('are of one company: from another one they are not there, and cannot be removed', async () => {
    const storage = open()
    const id = await storage.put(ours, bytes('nuestro'))
    expect(await storage.get(theirs, id)).toBeNull()
    await storage.remove(theirs, id)
    expect(text(await storage.get(ours, id))).toBe('nuestro')
  })

  it('are the same however the identifiers are written', async () => {
    const storage = open()
    const id = await storage.put(ours.toUpperCase(), bytes('nuestro'))
    expect(text(await storage.get(ours, id.toUpperCase()))).toBe('nuestro')
  })

  it('can be listed, each company its own, with when they were kept', async () => {
    const storage = open()
    expect(await storage.list(ours)).toEqual([])
    const before = Date.now()
    const ids = [await storage.put(ours, bytes('uno')), await storage.put(ours, bytes('dos'))]
    await storage.put(theirs, bytes('ajeno'))
    const listed = await storage.list(ours)
    expect(listed.map(({ fileId }) => fileId).toSorted()).toEqual(ids.toSorted())
    for (const { keptAt } of listed) {
      // Disks round their dates.
      expect(Math.abs(keptAt.getTime() - before)).toBeLessThan(10_000)
    }
  })

  it('are gone once removed, and removing one twice is not a failure', async () => {
    const storage = open()
    const [id, kept] = [
      await storage.put(ours, bytes('fuera')),
      await storage.put(ours, bytes('se queda')),
    ]
    await storage.remove(ours, id)
    await storage.remove(ours, id)
    expect(await storage.get(ours, id)).toBeNull()
    expect(text(await storage.get(ours, kept))).toBe('se queda')
  })

  it('do not change when whoever kept them goes on using the same bytes', async () => {
    const storage = open()
    const content = bytes('original')
    const id = await storage.put(ours, content)
    content.fill(0)
    ;(await storage.get(ours, id))?.fill(0)
    expect(text(await storage.get(ours, id))).toBe('original')
  })

  it.each(['../otra', '..', 'tarifa.pdf', '', 'C:\\tarifa'])(
    'never have «%s» in their path',
    async (name) => {
      const storage = open()
      const id = await storage.put(ours, bytes('x'))
      await expect(storage.get(ours, name)).rejects.toThrow('identificador')
      await expect(storage.remove(name, id)).rejects.toThrow('identificador')
      await expect(storage.put(name, bytes('x'))).rejects.toThrow('identificador')
    },
  )
})

describe('the files on disk', () => {
  it('are in a folder of their company, and there is none until there is a file', async () => {
    const folder = join(root, randomUUID())
    const storage = openDiskStorage(folder)
    expect(await storage.get(ours, randomUUID())).toBeNull()
    await expect(readdir(folder)).rejects.toMatchObject({ code: 'ENOENT' })
    const id = await storage.put(ours, bytes('x'))
    expect(await readdir(folder, { recursive: true })).toEqual([ours, join(ours, id)])
  })

  it('fail out loud when the disk does: nobody writes down a file that is not there', async () => {
    const folder = join(root, randomUUID())
    await writeFile(folder, 'esto no es una carpeta')
    await expect(openDiskStorage(folder).put(ours, bytes('x'))).rejects.toThrow()
  })
})
