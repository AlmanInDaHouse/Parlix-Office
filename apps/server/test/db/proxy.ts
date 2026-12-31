import { once } from 'node:events'
import { type AddressInfo, connect, createServer, type Socket } from 'node:net'
import type { Config } from '../../src/config.ts'

interface Line {
  client: Socket
  server: Socket | null
  /** What the client has said or, once it is dead, what it has said since. Queries travel as they are. */
  said: string
  isDead: boolean
  isDismissed: boolean
}

/** How Postgres ends each answer, but for the state of the transaction. */
const READY = Buffer.from([0x5a, 0, 0, 0, 5])
/** What it says when it closes a connection: an error, with its fields. */
const FIELDS = [
  ...['SFATAL', 'VFATAL', 'C57P01'],
  'Mterminating connection due to administrator command',
]
const GOODBYE = Buffer.from(`E\0\0\0\0${FIELDS.join('\0')}\0\0`, 'latin1')
GOODBYE.writeInt32BE(GOODBYE.length - 1, 1)

/** Between somebody and Postgres, to do what networks do. */
export async function openProxy(to: Pick<Config['database'], 'host' | 'port'>) {
  const lines = new Set<Line>()
  let waiting: (() => void)[] | null = null

  // By itself it would answer to whoever says goodbye, also in the name of one that is dead.
  const proxy = createServer({ allowHalfOpen: true }, (client) => {
    const line: Line = { client, server: null, said: '', isDead: false, isDismissed: false }
    lines.add(line)
    const unsent: Buffer[] = []
    client.on('data', (data) => {
      line.said += data.toString('latin1')
      if (line.server) line.server.write(data)
      else unsent.push(data)
    })
    client.on('error', () => {})
    client.on('end', () => line.isDead || client.end())
    client.on('close', () => {
      lines.delete(line)
      line.server?.destroy()
    })
    const goOn = () => {
      if (client.destroyed) return
      const server = connect(to.port, to.host)
      server.on('data', (data) => {
        if (line.isDead) return
        if (!line.isDismissed || !data.subarray(-6, -1).equals(READY)) return client.write(data)
        client.end(Buffer.concat([data, GOODBYE]))
        server.destroy()
      })
      server.on('error', () => {})
      server.on('close', () => line.isDead || client.destroy())
      for (const data of unsent) server.write(data)
      line.server = server
    }
    if (waiting) waiting.push(goOn)
    else goOn()
  })
  const alive = (said: string) =>
    [...lines].filter((line) => line.said.includes(said) && !line.isDead)
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')

  return {
    port: (proxy.address() as AddressInfo).port,
    /** How many connections somebody has open here. */
    open: () => lines.size,
    /** From now on nobody gets further than here, until it is let go. It gives how many are waiting. */
    hold() {
      const held: (() => void)[] = []
      waiting = held
      return () => held.length
    },
    letGo() {
      const held = waiting ?? []
      waiting = null
      for (const goOn of held) goOn()
    },
    /**
     * Postgres closes the connections where that has been said, right after their next answer: both things
     * arrive together, as when it is told to close one that is working. It gives how many there were.
     */
    dismiss(said: string) {
      const chosen = alive(said).filter((line) => !line.isDismissed)
      for (const line of chosen) line.isDismissed = true
      return chosen.length
    },
    /**
     * The connections where that has been said die without anybody telling this side: Postgres takes them
     * for closed, and whoever is here goes on talking to nobody. It gives how many there were.
     */
    kill(said: string) {
      const chosen = alive(said)
      for (const line of chosen) {
        line.isDead = true
        line.said = ''
        line.server?.destroy()
      }
      return chosen.length
    },
    /** In how many of those that are dead somebody is asking for that, to nobody. */
    unheard: (said: string) =>
      [...lines].filter((line) => line.isDead && line.said.includes(said)).length,
    /** By now this side gets to know as well that those are dead. */
    bury() {
      for (const { isDead, client } of lines) if (isDead) client.destroy()
    },
    async close() {
      for (const { client } of lines) client.destroy()
      proxy.close()
      await once(proxy, 'close')
    },
  }
}
