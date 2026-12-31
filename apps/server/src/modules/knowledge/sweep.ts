import { inArray } from 'drizzle-orm'
import type { Database } from '../../db/index.ts'
import type { StoragePort } from '../../ports/storage.ts'
import { report } from '../../report.ts'
import { removeFile } from './documents.ts'
import { document } from './tables.ts'

const HOUR_MS = 60 * 60 * 1000
/** A file is kept before its document is saved. By then nobody can still be in the middle of that. */
const SURE_AFTER_MS = HOUR_MS
/** How many are asked for at once. */
const BATCH = 1000

interface Dependencies {
  database: Pick<Database, 'withOrg'>
  storage: StoragePort
  listCompanies(): Promise<string[]>
}

/**
 * Throws away the files that no document has: they are left when a process dies between keeping one and
 * saving its document, or when one could not be removed with its own. Today only documents keep files.
 * Whoever keeps others has to be asked here first, or theirs would go too.
 */
export async function sweepFiles(
  { database, storage, listCompanies }: Dependencies,
  now = new Date(),
) {
  for (const orgId of await listCompanies()) {
    // First the files and then the documents: the other way round, one kept in between would look lost.
    const old = (await storage.list(orgId))
      .filter(({ keptAt }) => now.getTime() - keptAt.getTime() > SURE_AFTER_MS)
      .map(({ fileId }) => fileId)
    for (let from = 0; from < old.length; from += BATCH) {
      const some = old.slice(from, from + BATCH)
      const rows = await database.withOrg(
        orgId,
        (tx) =>
          tx
            .select({ fileId: document.fileId })
            .from(document)
            .where(inArray(document.fileId, some)),
        { readOnly: true },
      )
      const used = new Set(rows.map(({ fileId }) => fileId))
      for (const fileId of some) {
        if (!used.has(fileId)) await removeFile(storage, orgId, fileId)
      }
    }
  }
}

/** Now and every hour, until it is told to stop. If it fails once, the next one does it all. */
export function sweepOnTime(dependencies: Dependencies, everyMs = HOUR_MS) {
  const sweep = async () => {
    try {
      await sweepFiles(dependencies)
    } catch (error) {
      report('No se han podido borrar los ficheros sin documento', error)
    }
  }
  void sweep()
  const timer = setInterval(sweep, everyMs)
  return () => clearInterval(timer)
}
