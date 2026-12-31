import { randomUUID } from 'node:crypto'
import { loadConfig } from '../../src/config.ts'
import { createMailpit } from '../../src/ports/mailpit.ts'
import { baseConfig } from './harness.ts'

/** The real one. It belongs to every worktree: a test writes to its own addresses and touches nothing else. */
export function mailpitPorts() {
  baseConfig()
  const { smtpPort, mailpitPort } = loadConfig()
  return { smtpPort, apiPort: mailpitPort }
}

const ours = new Set<string>()
export function newAddress(name: string) {
  const address = `${name}-${randomUUID().slice(0, 8)}@prueba.example`
  ours.add(address)
  return address
}

interface Found {
  ID: string
  MessageID: string
  Subject: string
}
interface Mail {
  From: { Name: string; Address: string }
  Text: string
  HTML: string
}

async function ask(path: string, init?: RequestInit) {
  const url = `http://127.0.0.1:${mailpitPorts().apiPort}/api/v1/${path}`
  return fetch(url, init).catch((cause) => {
    throw new Error('Mailpit no está en marcha. Arráncalo con «pnpm infra:up».', { cause })
  })
}

/** All that has got there for an address: it does not matter who sent it. */
export async function mailsTo(address: string): Promise<Found[]> {
  const query = new URLSearchParams({ query: `to:"${address}"` })
  const { messages } = (await (await ask(`search?${query}`)).json()) as { messages: Found[] }
  return messages
}
export const readMail = async ({ ID }: Found) => (await (await ask(`message/${ID}`)).json()) as Mail

/**
 * Something that was there before. That a mail did not get there is only certain while Mailpit still has
 * what it had before that, and it may be empty.
 */
export async function leaveWitness() {
  const letter = {
    messageId: `<${randomUUID()}@parlix-office.example>`,
    to: newAddress('testigo'),
    subject: 'Prueba',
    text: 'Aquí estaba.',
    html: '<p>Aquí estaba.</p>',
  }
  const freely = { signal: new AbortController().signal, confirm: async () => {} }
  const { outcome } = await createMailpit(mailpitPorts()).send(letter, freely)
  if (outcome !== 'delivered') throw new Error(`Mailpit no lo ha cogido: ${outcome}`)
}

/** Deletes what these tests have sent, so that whoever looks at Mailpit finds only what matters. */
export async function tidyUp() {
  const IDs: string[] = []
  for (const address of ours) IDs.push(...(await mailsTo(address)).map(({ ID }) => ID))
  ours.clear()
  // Without any, Mailpit would take it for all of them.
  if (IDs.length > 0) await ask('messages', { method: 'DELETE', body: JSON.stringify({ IDs }) })
}
