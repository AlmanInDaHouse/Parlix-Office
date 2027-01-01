import { randomUUID } from 'node:crypto'
import { mkdir, open, readdir, readFile, rm, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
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
  /** All that a company has, for whoever looks for what nobody uses. */
  list: (orgId: string) => Promise<KeptFile[]>
}

export interface KeptFile {
  fileId: string
  keptAt: Date
}

/**
 * The files of a database, next to it. This computer has several of them, for development, for the
 * browser tests and one for each worktree, and the example company is the same in all.
 */
export const filesOf = ({ name }: { name: string }) =>
  fileURLToPath(new URL(`../../../../data/files/${name}`, import.meta.url))

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** The only pieces a path is made of. Anything else is a mistake of ours, or an attack. */
function pathOf(...pieces: [orgId: string, fileId?: string]): string {
  const ids = pieces.map((id = '') => id.toLowerCase())
  if (!ids.every((id) => UUID.test(id))) {
    throw new Error('Un fichero se guarda y se pide con el identificador de su empresa y el suyo')
  }
  return join(...ids)
}

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'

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
        if (isMissing(error)) return null
        throw error
      }
    },
    remove: async (orgId, fileId) => {
      await rm(join(folder, pathOf(orgId, fileId)), { force: true })
    },
    list: async (orgId) => {
      const own = join(folder, pathOf(orgId))
      const files: KeptFile[] = []
      try {
        for (const fileId of await readdir(own)) {
          // What we have not put there is not ours to talk about.
          if (!UUID.test(fileId)) continue
          files.push({ fileId, keptAt: (await stat(join(own, fileId))).mtime })
        }
      } catch (error) {
        // It has kept nothing yet. If one has just been removed, the next time will do.
        if (!isMissing(error)) throw error
      }
      return files
    },
  }
}

export function openMemoryStorage(): StoragePort {
  const files = new Map<string, { content: Uint8Array; keptAt: Date }>()
  return {
    put: async (orgId, content) => {
      const fileId = randomUUID()
      files.set(pathOf(orgId, fileId), { content: new Uint8Array(content), keptAt: new Date() })
      return fileId
    },
    get: async (orgId, fileId) => {
      const kept = files.get(pathOf(orgId, fileId))
      return kept ? new Uint8Array(kept.content) : null
    },
    remove: async (orgId, fileId) => {
      files.delete(pathOf(orgId, fileId))
    },
    list: async (orgId) => {
      const own = pathOf(orgId)
      return [...files].flatMap(([path, { keptAt }]) =>
        dirname(path) === own ? [{ fileId: basename(path), keptAt }] : [],
      )
    },
  }
}
