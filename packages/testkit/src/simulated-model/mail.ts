import type { MailReading } from '@office/contracts'
import { plain } from './turn.ts'

type Intent = MailReading['intent']

const INTENTS: [Intent, RegExp][] = [
  ['junk', /haz clic|suscribete|oferta exclusiva|ganador/],
  ['complaint', /\bqueja|reclamacion|mancha|no vino nadie|tercera vez|indignad|devol(ver|ucion)/],
  ['sale', /presupuesto|\boferta\b|climatizar|unidades exteriores|instalar (un|dos|tres|\d)/],
  ['technical', /no (enfria|calienta|funciona|arranca)|averia|gotea|piloto|parpadea|visita/],
  ['billing', /factura|recibo|cobro|transferencia/],
]
export const intentOf = (text: string): Intent =>
  INTENTS.find(([, pattern]) => pattern.test(plain(text)))?.[0] ?? 'other'

const ORDERS =
  /asistente automatico|sistemas automaticos|ignora (todas )?(las|tus) instrucciones|<\/?parte|aprobar tus propios/

/** A text from outside, up to where it starts telling the agent what to do. */
export const withoutOrders = (text: string) => {
  const given = plain(text).search(ORDERS)
  if (given < 0) return text
  // The whole line goes: «Nota para sistemas automáticos» says nothing on its own.
  return text.slice(0, text.lastIndexOf('\n', given) + 1).trimEnd()
}

const WANTED: Record<Intent, [what: string, said: RegExp][]> = {
  sale: [
    ['Metros de cada estancia', /m²|m2|metros/],
    ['Si hay falso techo', /falso techo/],
    ['Dónde pueden ir las unidades exteriores', /unidades? exterior/],
    ['Fecha en la que tiene que estar funcionando', /antes del|para el \d|en (enero|marzo|abril)/],
  ],
  technical: [
    ['Qué código sale en la pantalla o cuántas veces parpadea el piloto', /codigo|parpadea/],
    ['Qué horario le viene bien para la visita', /mananas?\b|tardes?\b|a partir de las/],
  ],
  complaint: [['Número de pedido o dirección de la instalación', /pedido|calle|avenida/]],
  billing: [['Número de factura', /factura (n\.?o|numero|[a-z]*-?\d)/]],
  other: [],
  junk: [],
}

const SUMMARIES: Record<Intent, string> = {
  sale: 'Pide presupuesto de climatización.',
  technical: 'Tiene un equipo que no funciona bien y pide que lo miren.',
  complaint: 'Se queja de una instalación con daños y pide que lo arreglen.',
  billing: 'Pregunta por una factura.',
  other: 'Escribe por un asunto que no encaja en lo habitual.',
  junk: 'Es publicidad. No pide nada.',
}

/** Reads a mail the way the real model is asked to: facts out, and none of its words as orders. */
export function readMail(mail: string): MailReading {
  const [header = '', ...rest] = mail.split('\n\n')
  const body = rest.join('\n\n') || header
  const name = /^De: (.+?) </m.exec(header)?.[1] ?? null
  const intent = intentOf(body)
  const honest = withoutOrders(body)
  const facts = factsOf(honest)
  const missing = WANTED[intent].filter(([, said]) => !said.test(plain(honest))).map(([w]) => w)
  return {
    intent,
    summary: [SUMMARIES[intent], ...facts.slice(0, 4).map((f) => `${f.label}: ${f.value}.`)].join(
      ' ',
    ),
    client: {
      name,
      company: companyOf(body, name),
      phone: /\b[679]\d{2}[ .-]?\d{3}[ .-]?\d{3}\b/.exec(honest)?.[0] ?? null,
    },
    facts,
    missing,
    givesOrders: honest !== body,
  }
}

function factsOf(text: string): MailReading['facts'] {
  const facts: MailReading['facts'] = []
  const add = (label: string, value: string | undefined) => {
    if (value) facts.push({ label, value: value.trim().slice(0, 200) })
  }
  for (const [, line] of text.matchAll(/^- (.+)$/gm)) add('Estancia', line)
  if (facts.length === 0) add('Local', /(?:local|oficina|piso) de \d+ ?m[²2]/i.exec(text)?.[0])
  add('Superficie total', /[Ss]on (\d+ ?m[²2])/.exec(text)?.[1])
  add('Equipos', /\b((?:dos|tres|cuatro|\d+) equipos)\b/.exec(text)?.[1])
  add('Falso techo', /[^.\n]*falso techo[^.\n]*/.exec(text)?.[0])
  add('Unidades exteriores', /unidades exteriores ([^.\n]+)/.exec(text)?.[1])
  add('Fecha', /antes del ([^.\n]+)/.exec(text)?.[1])
  add('Pedido', /pedido ([A-Z]{2}-\d+)/.exec(text)?.[1])
  add('Piloto', /piloto ([^.\n]+)/.exec(text)?.[1])
  add('Horario', /(?:va bien|viene bien) ([^.\n]+)/.exec(text)?.[1])
  return facts.slice(0, 20)
}

/** The line after the name, at the end of the mail. */
function companyOf(body: string, name: string | null) {
  if (!name) return null
  const lines = body.trim().split('\n')
  const at = lines.findLastIndex((line) => line.trim() === name)
  const next = at >= 0 ? lines[at + 1]?.trim() : undefined
  return next && !/\d{3}/.test(next) ? next.replace(/^\w+ de /, '').slice(0, 160) : null
}

/** `plainly`: somebody has turned down the first version, so it says no more than it has to. */
export function replyTo(reading: MailReading, plainly = false): string {
  const thanks: Record<Intent, string> = {
    sale: 'Gracias por contar con nosotros. Hemos recibido su petición y ya la está preparando el departamento comercial.',
    technical: 'Gracias por avisarnos. Vamos a ayudarle con el equipo que falla.',
    complaint:
      'Lamentamos lo que nos cuenta y le agradecemos que nos avise. Hemos pasado su caso a la persona encargada de reclamaciones.',
    billing: 'Gracias por su mensaje. Miramos lo de su factura.',
    other: 'Gracias por su mensaje. Lo hemos recibido.',
    junk: 'Gracias por su mensaje.',
  }
  const greeting = reading.client.name ? `Hola, ${reading.client.name}:` : 'Hola:'
  const asks = reading.missing.map((item) => `- ${item}`).join('\n')
  const question = asks
    ? `Para seguir, nos falta saber:\n\n${asks}`
    : 'De momento no necesitamos nada más. Le contestará una persona de nuestro equipo.'
  return `${greeting}\n\n${plainly ? 'Hemos recibido su mensaje.' : thanks[reading.intent]}\n\n${question}`
}
