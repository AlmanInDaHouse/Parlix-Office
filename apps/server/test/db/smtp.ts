import { once } from 'node:events'
import { type AddressInfo, connect, createServer, type Server, type Socket } from 'node:net'

const servers = new Set<{ server: Server; sockets: Set<Socket> }>()

/** A server of this computer, in a free port. `closeServers` closes them all, with whoever is talking. */
export async function listen(onConnection: (socket: Socket) => void) {
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    // Whoever hangs up in the middle is what these tests are about.
    socket.on('error', () => {}).on('close', () => sockets.delete(socket))
    onConnection(socket)
  })
  servers.add({ server, sockets })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return (server.address() as AddressInfo).port
}

export async function closeServers() {
  for (const { server, sockets } of servers) {
    for (const socket of sockets) socket.destroy()
    server.close()
  }
  servers.clear()
}

/** What it says to each thing it is told. Null: it hangs up. */
export interface Lines {
  greeting?: string | null
  RCPT?: string | null
  /** To the first line of the mail. */
  content?: null
  /** Once it has all of it. */
  end?: string | null
}

/** A mail server that says what the test wants, and keeps all it is told. */
export async function openSmtpServer(lines: Lines) {
  const heard: string[] = []
  const port = await listen((socket) => {
    const say = (line: string | null | undefined, usual: string) => {
      if (line === null) socket.destroy()
      else socket.write(`${line ?? usual}\r\n`)
    }
    let isMail = false
    let rest = ''
    say(lines.greeting, '220 prueba Mailpit (parlix-office) ESMTP Service ready')
    socket.setEncoding('utf8').on('data', (text: string) => {
      rest += text
      for (let end = rest.indexOf('\r\n'); end >= 0; end = rest.indexOf('\r\n')) {
        const line = rest.slice(0, end)
        rest = rest.slice(end + 2)
        heard.push(line)
        if (isMail) {
          if (lines.content === null) return socket.destroy()
          if (line !== '.') continue
          isMail = false
          say(lines.end, '250 2.0.0 Ok: queued')
        } else if (line.startsWith('DATA')) {
          isMail = true
          say(undefined, '354 Start mail input')
        } else if (line.startsWith('RCPT')) say(lines.RCPT, '250 2.1.5 Ok')
        else if (line.startsWith('QUIT')) say(undefined, '221 2.0.0 Bye')
        else say(undefined, '250 2.0.0 Ok')
      }
    })
  })
  return { port, heard }
}

/** How far a mail gets: nothing of it, half of it, or all of it without its sender hearing so. */
export type Until = 'nothing' | 'half' | 'unheard'

/**
 * A door in front of a mail server. The mail for each address goes as far as the test says, until it says
 * otherwise. `stopped` tells which ones are there.
 */
export async function openDoor(to: number) {
  const until = new Map<string, Until>()
  const stopped = new Set<string>()
  const waiting = new Map<string, () => void>()
  const port = await listen((client) => {
    const server = connect(to, '127.0.0.1')
    client.on('close', () => server.destroy())
    server.on('close', () => client.destroy()).on('error', () => client.destroy())
    let address = ''
    let isMail = false
    client.on('data', (chunk) => {
      const text = chunk.toString('latin1')
      address = /^RCPT TO:<([^>]*)>/im.exec(text)?.[1] ?? address
      const how = until.get(address)
      if (how === 'nothing') {
        stopped.add(address)
        waiting.set(address, () => server.write(chunk))
        return
      }
      if (isMail && how === 'half') {
        if (!stopped.has(address)) server.write(chunk.subarray(0, chunk.length / 2))
        stopped.add(address)
        return
      }
      if (/^DATA\r\n/im.test(text)) isMail = true
      server.write(chunk)
    })
    server.on('data', (chunk) => {
      const isEnd = isMail && chunk.toString('latin1').startsWith('250')
      if (isEnd && until.get(address) === 'unheard') stopped.add(address)
      else client.write(chunk)
    })
  })
  return {
    port,
    stopped,
    hold: (address: string, how: Until) => void until.set(address, how),
    /** Lets through what it was holding, and all that comes after. */
    open(address?: string) {
      for (const one of address ? [address] : [...until.keys()]) {
        until.delete(one)
        stopped.delete(one)
        waiting.get(one)?.()
        waiting.delete(one)
      }
    },
  }
}
