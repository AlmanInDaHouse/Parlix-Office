import type { Database } from '../../db/index.ts'

export interface WatcherDependencies {
  database: Pick<Database, 'withOrg'>
  listCompanies(): Promise<string[]>
  now?: () => Date
}

/** Not written yet: it looks and does nothing. */
export function openWatcher(_: WatcherDependencies): { look(): Promise<void> } {
  return { look: async () => {} }
}
