import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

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

/**
 * The files of a database, next to it. This computer has several of them, for development, for the
 * browser tests and one for each worktree, and the example company is the same in all.
 */
export const filesOf = ({ name }: { name: string }) =>
  fileURLToPath(new URL(`../../../../data/files/${name}`, import.meta.url))

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** The only two pieces a path is made of. Anything else is a mistake of ours, or an attack. */
function pathOf(orgId: string, fileId: string): string {
  const ids = [orgId, fileId].map((id) => id.toLowerCase())
  if (!ids.every((id) => UUID.test(id))) {
    throw new Error('Un fichero se guarda y se pide con el identificador de su empresa y el suyo')
  }
  return join(...ids)
}

export function openDiskStorage(folder: string): StoragePort {
  return {
    put: async (orgId, content) => {
      const fileId = randomUUID()
      const path = join(folder, pathOf(orgId, fileId))
      await mkdir(dirname(path), { recursive: true })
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
      try {
        return await readFile(join(folder, pathOf(orgId, fileId)))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
    },
    remove: async (orgId, fileId) => {
      await rm(join(folder, pathOf(orgId, fileId)), { force: true })
    },
  }
}

export function openMemoryStorage(): StoragePort {
  const files = new Map<string, Uint8Array>()
  return {
    put: async (orgId, content) => {
      const fileId = randomUUID()
      files.set(pathOf(orgId, fileId), new Uint8Array(content))
      return fileId
    },
    get: async (orgId, fileId) => {
      const content = files.get(pathOf(orgId, fileId))
      return content ? new Uint8Array(content) : null
    },
    remove: async (orgId, fileId) => {
      files.delete(pathOf(orgId, fileId))
    },
  }
}
