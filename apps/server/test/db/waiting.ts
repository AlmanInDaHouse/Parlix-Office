import type { TestDatabase } from './harness.ts'

/**
 * Comes back when that many transactions are waiting for another one to finish, or when what was
 * started has ended without waiting for anybody. With it, a race always goes the same way: whoever does
 * not wait when they should has already looked, and is caught.
 */
export async function untilWaiting(test: TestDatabase, many: number, started?: Promise<unknown>) {
  const watch = await test.connect('admin')
  let isOver = false
  const over = () => {
    isOver = true
  }
  started?.then(over, over)
  while (!isOver) {
    const { rowCount } = await watch.query(
      `SELECT FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    )
    if ((rowCount ?? 0) >= many) break
  }
  await watch.end()
}

/** Something to wait for, and what lets it go on. */
export function door() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}
