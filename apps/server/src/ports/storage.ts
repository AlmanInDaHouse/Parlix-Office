import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Where the original files are kept. A file is known by its company and by an
 * identifier made here: the name it came with is never part of the path.
 */
export interface StoragePort {
  /** Resolves once the file is safe, so its row can be written afterwards. */
  put: (orgId: string, content: Uint8Array) => Promise<string>
  /** Null when this company has no such file. */
  get: (orgId: string, fileId: string) => Promise<Uint8Array | null>
  remove: (orgId: string, fileId: string) => Promise<void>
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** The only two pieces a path is made of. Anything else is a mistake of ours, or an attack. */
function assertIds(...ids: string[]): void {
  if (!ids.every((id) => UUID.test(id))) {
    throw new Error('Un fichero se guarda y se pide con el identificador de su empresa y el suyo')
  }
}

export function openDiskStorage(folder: string): StoragePort {
  return {
    put: async (orgId, content) => {
      assertIds(orgId)
      const fileId = randomUUID()
      await mkdir(join(folder, orgId), { recursive: true })
      const path = join(folder, orgId, fileId)
      const file = await open(path, 'wx')
      try {
        await file.writeFile(content)
        await file.sync()
      } catch (error) {
        await file.close()
        await rm(path, { force: true })
        throw error
      }
      await file.close()
      return fileId
    },
    get: async (orgId, fileId) => {
      assertIds(orgId, fileId)
      try {
        return await readFile(join(folder, orgId, fileId))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
    },
    remove: async (orgId, fileId) => {
      assertIds(orgId, fileId)
      await rm(join(folder, orgId, fileId), { force: true })
    },
  }
}

export function openMemoryStorage(): StoragePort {
  const files = new Map<string, Uint8Array>()
  return {
    put: async (orgId, content) => {
      assertIds(orgId)
      const fileId = randomUUID()
      files.set(`${orgId}/${fileId}`, content.slice())
      return fileId
    },
    get: async (orgId, fileId) => {
      assertIds(orgId, fileId)
      return files.get(`${orgId}/${fileId}`)?.slice() ?? null
    },
    remove: async (orgId, fileId) => {
      assertIds(orgId, fileId)
      files.delete(`${orgId}/${fileId}`)
    },
  }
}
