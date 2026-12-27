/**
 * pnpm demo:mail [consulta | queja | venta | trampa] [respuesta]
 *
 * Clients of Brisa Norte write to the company by SMTP. It only knows the Mailpit of this computer,
 * so nothing gets to a real person.
 */
import { existsSync } from 'node:fs'
import { brisaNorteMailbox, brisaNorteMails, type DemoMail } from '@office/testkit'
import nodemailer from 'nodemailer'
import { loadConfig } from '../src/config.ts'

const envFile = new URL('../../../.env.local', import.meta.url)
if (existsSync(envFile)) process.loadEnvFile(envFile)
const { smtpPort, mailpitPort } = loadConfig()
const mailpit = `http://127.0.0.1:${mailpitPort}`

/** The last thing the company sent to that client, to answer in the same thread. */
async function lastAnswerTo(email: string) {
  const query = encodeURIComponent(`from:"${brisaNorteMailbox}" to:"${email}"`)
  const response = await fetch(`${mailpit}/api/v1/search?query=${query}&limit=1`)
  if (!response.ok) throw new Error(`Mailpit contesta ${response.status}`)
  const { messages } = (await response.json()) as {
    messages: { MessageID: string; Subject: string }[]
  }
  return messages[0]
}

async function deliver(mails: DemoMail[], answering: boolean) {
  const transport = nodemailer.createTransport({
    host: '127.0.0.1',
    port: smtpPort,
    disableFileAccess: true,
    disableUrlAccess: true,
  })
  for (const { from, subject, text, reply } of mails) {
    const previous = answering ? await lastAnswerTo(from.email) : undefined
    if (answering && !previous)
      throw new Error(`A ${from.name} todavía no se le ha contestado: no tiene a qué responder.`)
    await transport.sendMail({
      from: { name: from.name, address: from.email },
      to: brisaNorteMailbox,
      subject: previous?.Subject ?? subject,
      text: answering ? (reply ?? '') : text,
      ...(previous && {
        inReplyTo: `<${previous.MessageID}>`,
        references: `<${previous.MessageID}>`,
      }),
    })
    console.info(`Correo de ${from.name}: ${previous?.Subject ?? subject}`)
  }
  console.info(`Se ven en http://localhost:${mailpitPort}`)
}

const [key, extra] = process.argv.slice(2)
const chosen = key ? brisaNorteMails.filter((mail) => mail.key === key) : brisaNorteMails
const answering = extra === 'respuesta'
if (chosen.length === 0 || (extra && !answering)) {
  const keys = brisaNorteMails.map((mail) => mail.key).join(' | ')
  console.error(`Uso: pnpm demo:mail [${keys}] [respuesta]`)
  process.exit(2)
}
if (answering && !chosen[0]?.reply) {
  console.error('Ese cliente no contesta: solo lo hacen «consulta» y «venta».')
  process.exit(2)
}
try {
  await deliver(chosen, answering)
} catch (error) {
  const { code, message } = error as Error & { code?: string }
  console.error(code === 'ESOCKET' ? 'Mailpit no contesta. Arráncalo con pnpm infra:up' : message)
  process.exit(1)
}
