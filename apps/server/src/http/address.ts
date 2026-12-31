import type { HttpBindings } from '@hono/node-server'

const THIS_COMPUTER = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

export const isThisComputer = (address: string | null) =>
  address !== null && THIS_COMPUTER.has(address)

/**
 * The network address of whoever calls, or null when there is no knowing. What people ask comes through
 * our web, which runs on this computer and writes at the end of a header who it is for. What is before
 * that, or comes straight from another computer, anybody can write.
 */
export function addressOf(
  bindings: Partial<HttpBindings> | undefined,
  passedOnFor: string | undefined,
): string | null {
  const caller = bindings?.incoming?.socket.remoteAddress ?? null
  if (!isThisComputer(caller)) return caller
  return passedOnFor?.split(',').at(-1)?.trim() || caller
}
