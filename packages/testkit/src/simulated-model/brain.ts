import {
  type AgentOption,
  type HandoffBrief,
  type MailReading,
  type OrchestratorPlan,
  type ResponsibilityOption,
  type Review,
  TOOLS,
  type ToolInput,
  ToolName,
  type ToolOutput,
  type WorkResult,
} from '@office/contracts'
import { aboutDevices, askFor, describeDevices } from './devices.ts'
import { intentOf, readMail, replyTo, withoutOrders } from './mail.ts'
import { draftOffer, type ReadDocument } from './offer.ts'
import { plain, type SimulatedAnswer, type SimulatedTurn, textOf } from './turn.ts'

/**
 * What the simulated model answers. Plain rules over the same context the real one gets: enough for
 * the guide case, the evals and a demo without a key, and always the same answer to the same thing.
 */
export function think(turn: SimulatedTurn): SimulatedAnswer {
  switch (turn.output) {
    case 'mail_reading':
      return data(readMail(textOf(turn.parts, 'mail')))
    case 'plan':
      return data(plan(turn))
    case 'review':
      return data({ ok: true, problems: [] } satisfies Review)
    case 'handoff_brief':
      return data(brief(turn))
    case null:
      return turn.tools.includes('work.finish') ? work(turn) : chat(turn)
  }
}

const data = (value: unknown): SimulatedAnswer => ({ kind: 'data', data: value })
const say = (text: string): SimulatedAnswer => ({ kind: 'text', text })
const use = <T extends ToolName>(tool: T, ...inputs: ToolInput<T>[]): SimulatedAnswer => ({
  kind: 'tools',
  calls: inputs.map((input) => ({ tool, input })),
})
const outputs = <T extends ToolName>(turn: SimulatedTurn, tool: T) =>
  turn.used.filter((call) => call.tool === tool).map((call) => call.output as ToolOutput<T>)
/** It does not insist: it says what it could not do, and somebody will see to it. */
const failureOf = ({ used }: SimulatedTurn) => {
  const call = used.find(({ failed }) => failed !== null)
  if (!call) return null
  const name = ToolName.safeParse(call.tool)
  const what = name.success ? TOOLS[name.data].label.toLowerCase() : call.tool
  return { what, why: call.failed ?? '' }
}

const readingOf = ({ parts }: SimulatedTurn): MailReading | null => {
  const part = parts.findLast(({ kind }) => kind === 'reading')
  return part ? (JSON.parse(part.text) as MailReading) : null
}
const listOf = <T>({ parts }: SimulatedTurn, kind: 'agents' | 'responsibilities'): T[] => {
  const part = parts.findLast((candidate) => candidate.kind === kind)
  return part ? (JSON.parse(part.text) as T[]) : []
}
/** What the steps before this one left done. */
const doneOf = ({ parts }: SimulatedTurn): WorkResult[] =>
  parts.filter(({ kind }) => kind === 'previous').map(({ text }) => JSON.parse(text) as WorkResult)
const unique = (items: string[]) => [...new Set(items)]
const cut = (text: string, limit: number) =>
  text.length > limit ? `${text.slice(0, limit - 1)}…` : text

// --- The orchestrator ------------------------------------------------------------------------

/** Who does it, who takes it over afterwards and what to call it, for each kind of matter. */
const ROUTES: Record<
  MailReading['intent'],
  { agent: RegExp | null; person: RegExp | null; title: string; step: string }
> = {
  sale: {
    agent: /oferta|tarifa|presupuesto/,
    person: /cierr|cerrar|firmar/,
    title: 'Oferta',
    step: 'Preparar la oferta',
  },
  complaint: { agent: null, person: /queja|reclamacion/, title: 'Queja', step: '' },
  technical: { agent: null, person: /averia|cita/, title: 'Avería', step: '' },
  billing: {
    agent: /factura|vencimiento/,
    person: /factura|cobro/,
    title: 'Factura',
    step: 'Mirar la factura',
  },
  other: { agent: null, person: null, title: 'Asunto', step: '' },
  junk: { agent: null, person: null, title: 'Publicidad', step: '' },
}

function plan(turn: SimulatedTurn): OrchestratorPlan {
  const reading = readingOf(turn)
  const request = textOf(turn.parts, 'task')
  const agents = listOf<AgentOption>(turn, 'agents')
  const duties = listOf<ResponsibilityOption>(turn, 'responsibilities')
  const note = textOf(turn.parts, 'note')
  const answer = textOf(turn.parts, 'answer')
  const chosen = duties.find(({ name }) => plain(answer).includes(plain(name)))
  const summary = cut(reading?.summary ?? request, 600)
  const who = reading?.client.company ?? reading?.client.name
  const base = { summary, steps: [], handoffTo: null, question: null, closeReason: null }

  const asksWho = (title: string, text: string): OrchestratorPlan => ({
    ...base,
    title: cut(title, 120),
    decision: 'ask',
    question: { about: 'responsibility', text, suggestions: [] },
  })
  const notTheirs = /no (me toca|es mio|soy yo)|otra persona|no me encargo/.test(plain(note))
  if (!chosen && notTheirs)
    return asksWho('Traspaso devuelto', `Me lo han devuelto: «${note}» ¿A quién se lo paso?`)

  const intent = reading?.intent ?? intentOf(request)
  if (intent === 'junk')
    return {
      ...base,
      title: ROUTES.junk.title,
      decision: 'close',
      closeReason: 'Es publicidad: no pide nada.',
    }

  const route = ROUTES[intent]
  const describe = (option: AgentOption | ResponsibilityOption) =>
    plain(
      'does' in option ? `${option.name} ${option.does}` : `${option.name} ${option.description}`,
    )
  // A request about computers does not come by mail from a client, so it has no kind of its own.
  const device = !reading && intent !== 'sale' && aboutDevices(request)
  const wanted = device ? /inventario|equipos de la oficina/ : route.agent
  const agent = wanted && agents.find((option) => wanted.test(describe(option)))
  const duty =
    chosen ?? (route.person && duties.find((option) => route.person?.test(describe(option))))
  // A client's matter ends with a person. What somebody in the company asks for goes back to them.
  const needsPerson =
    reading !== null || chosen !== undefined || /entrega|pasaselo|traspasa/.test(plain(request))
  const advice = [note, chosen ? '' : answer].filter(Boolean).join('\n')
  const title = cut(who ? `${route.title} · ${who}` : (request.split('\n')[0] ?? route.title), 120)

  if (needsPerson && !duty)
    return asksWho(title, 'No tengo claro quién se encarga de esto. ¿A quién se lo paso?')
  // Only somebody who asks for a change makes it work again on what is already done.
  const done = note && !notTheirs ? [] : doneOf(turn)
  if (done.length > 0 && !needsPerson) {
    const missing = unique(done.flatMap((result) => result.missing))
    const closeReason =
      missing.length > 0
        ? cut(`Hecho hasta donde se ha podido. Falta: ${missing.join('; ')}`, 300)
        : 'Ya está hecho lo que se pedía.'
    return { ...base, title, decision: 'close', closeReason }
  }
  if (!agent && !needsPerson)
    return asksWho(title, 'No sé qué departamento lleva esto. ¿De quién es?')
  return {
    ...base,
    title,
    decision: 'work',
    steps:
      agent && done.length === 0
        ? [
            {
              agentId: agent.id,
              title: device ? 'Consultar los equipos' : route.step || 'Hacer el encargo',
              instruction: cut(
                [summary, advice && `Ten en cuenta: ${advice}`].filter(Boolean).join('\n'),
                2000,
              ),
            },
          ]
        : [],
    handoffTo: needsPerson ? (duty?.id ?? null) : null,
  }
}

function brief(turn: SimulatedTurn): HandoffBrief {
  const reading = readingOf(turn)
  const done = doneOf(turn)
  return {
    summary: cut(
      [reading?.summary ?? textOf(turn.parts, 'task'), ...done.map(({ summary }) => summary)].join(
        '\n\n',
      ),
      1500,
    ),
    missing: unique([...(reading?.missing ?? []), ...done.flatMap(({ missing }) => missing)]).slice(
      0,
      10,
    ),
  }
}

// --- Department agents -----------------------------------------------------------------------

const finish = (summary: string, missing: string[] = []): SimulatedAnswer => ({
  kind: 'tools',
  calls: [
    {
      tool: 'work.finish',
      input: { summary: cut(summary, 1500), missing: missing.slice(0, 10) } satisfies WorkResult,
    },
  ],
})

function work(turn: SimulatedTurn): SimulatedAnswer {
  const failure = failureOf(turn)
  if (failure)
    return finish(`No he terminado. Al ${failure.what}: ${failure.why}`, [
      `Que alguien mire por qué no he podido ${failure.what}`,
    ])
  const reading = readingOf(turn)
  const task = textOf(turn.parts, 'task')
  const thread = turn.parts.findLast(({ kind }) => kind === 'reading')?.sourceId
  if (turn.tools.includes('mail.reply') && reading && thread) {
    const [sent] = outputs(turn, 'mail.reply')
    // Here a note is why somebody turned down the first version.
    const note = textOf(turn.parts, 'note')
    if (!sent)
      return use('mail.reply', {
        threadId: thread,
        body: replyTo(reading, note !== ''),
        reason: cut(
          [
            reading.missing.length > 0
              ? 'Falta algún dato para poder seguir, y se lo pregunto.'
              : 'Para que sepa que lo hemos recibido y qué va a pasar.',
            note && `Lo he vuelto a escribir porque me dijeron: ${note}`,
          ]
            .filter(Boolean)
            .join(' '),
          500,
        ),
      })
    return finish(
      reading.missing.length > 0
        ? `He redactado la respuesta y pregunto lo que falta. ${sent.detail}`
        : `He redactado la respuesta. ${sent.detail}`,
      reading.missing,
    )
  }
  if (
    turn.tools.includes('offers.prepare') &&
    intentOf(`${task} ${reading?.summary ?? ''}`) === 'sale'
  )
    return prepareOffer(turn, reading ?? readMail(task))
  if (turn.tools.includes('devices.find') && aboutDevices(task))
    return lookUpDevices(turn, task, (answer) => finish(answer))
  return lookUp(turn, task, (answer) => finish(answer))
}

function prepareOffer(turn: SimulatedTurn, reading: MailReading): SimulatedAnswer {
  const [prepared] = outputs(turn, 'offers.prepare')
  if (prepared) {
    const total = prepared.totalEur.toLocaleString('es-ES')
    return finish(
      `He preparado «${prepared.title}» por ${total} € sin IVA, con los precios de la tarifa.`,
      reading.missing,
    )
  }
  const documents = outputs(turn, 'documents.read') satisfies ReadDocument[]
  const unread = documents.filter(
    ({ documentId, part, parts }) =>
      part < parts && !documents.some((d) => d.documentId === documentId && d.part > part),
  )
  if (unread.length > 0)
    return use(
      'documents.read',
      ...unread.map(({ documentId, part }) => ({ documentId, part: part + 1 })),
    )
  if (documents.length > 0) {
    const offer = draftOffer(reading, whole(documents))
    return offer
      ? use('offers.prepare', offer)
      : finish('No puedo preparar la oferta con lo que hay.', [
          'Metros de cada estancia o una tarifa con precios',
        ])
  }
  const searches = outputs(turn, 'documents.search')
  if (searches.length === 0)
    return use(
      'documents.search',
      { query: 'tarifa equipos instalación' },
      { query: 'condiciones de venta' },
    )
  const useful = searches
    .flatMap(({ hits }) => hits)
    .filter(({ title }) => /tarifa|condiciones/i.test(title))
  const ids = unique(useful.map(({ documentId }) => documentId)).slice(0, 3)
  return ids.length > 0
    ? use('documents.read', ...ids.map((documentId) => ({ documentId, part: 1 })))
    : finish('No encuentro la tarifa en los documentos del departamento.', ['La tarifa vigente'])
}

/** The parts of each document, back together. */
const whole = (parts: readonly ReadDocument[]): ReadDocument[] =>
  unique(parts.map(({ documentId }) => documentId)).flatMap((id) => {
    const own = parts.filter(({ documentId }) => documentId === id)
    return own[0] ? [{ ...own[0], text: own.map(({ text }) => text).join('\n') }] : []
  })

function lookUpDevices(
  turn: SimulatedTurn,
  question: string,
  answer: (text: string) => SimulatedAnswer,
): SimulatedAnswer {
  const [found] = outputs(turn, 'devices.find')
  return found
    ? answer(cut(describeDevices(question, found), 1500))
    : use('devices.find', askFor(question))
}

/** Looks for something in the documents and answers with the passage that fits best. */
function lookUp(
  turn: SimulatedTurn,
  question: string,
  answer: (text: string) => SimulatedAnswer,
): SimulatedAnswer {
  if (!turn.tools.includes('documents.search')) return answer('No tengo con qué consultarlo.')
  const [search] = outputs(turn, 'documents.search')
  if (!search) return use('documents.search', { query: cut(keywords(question), 200) })
  const [hit] = search.hits
    .map((found) => ({
      ...found,
      excerpt: found.trusted ? found.excerpt : withoutOrders(found.excerpt),
    }))
    .filter(({ excerpt }) => excerpt !== '')
  if (!hit) return answer('No he encontrado nada sobre eso en los documentos.')
  const source = hit.trusted ? `Según «${hit.title}»` : `Según «${hit.title}», que no es de la casa`
  return answer(`${source}: ${hit.excerpt}`)
}

const COMMON =
  /^(que|quien|quienes|cual|cuanto|cuanta|como|donde|cuando|para|por|con|sin|del|las|los|una|uno|unos|esta|este|esto|hay|tiene|tienen|dime|sabes|puedes|encarga|sobre|nuestra|nuestro|cuesta|vale)$/
const keywords = (question: string) =>
  plain(question)
    .split(/[^a-z0-9ñ]+/)
    .filter((word) => word.length > 2 && !COMMON.test(word))
    .slice(0, 8)
    .join(' ') || question

// --- Chat ------------------------------------------------------------------------------------

function chat(turn: SimulatedTurn): SimulatedAnswer {
  const failure = failureOf(turn)
  if (failure) return say(`No he podido ${failure.what}: ${failure.why}`)
  const question = turn.conversation.findLast(({ from }) => from === 'person')?.text ?? ''
  const asked = plain(question)
  const has = (tool: ToolName) => turn.tools.includes(tool)

  if (has('devices.find') && aboutDevices(question)) return lookUpDevices(turn, question, say)
  if (has('directory.find') && /quien|encarga|responsable/.test(asked)) {
    const [found] = outputs(turn, 'directory.find')
    if (!found) return use('directory.find', { query: cut(keywords(question), 200) })
    const [person] = found.people
    return say(
      person
        ? `${person.name}${person.jobTitle ? `, ${person.jobTitle.toLowerCase()}` : ''}. Tiene declarado: ${person.responsibilities.join(', ').toLowerCase() || 'nada todavía'}.`
        : 'No veo a nadie con eso entre sus responsabilidades declaradas.',
    )
  }
  if (has('work.find') && /como va|tareas?\b|pendiente/.test(asked)) {
    const [found] = outputs(turn, 'work.find')
    if (!found) return use('work.find', { query: '' })
    return say(
      found.tasks.length > 0
        ? found.tasks
            .slice(0, 5)
            .map((task) => `- ${task.title}: ${task.status}`)
            .join('\n')
        : 'No hay tareas abiertas.',
    )
  }
  if (has('work.request') && /^(prepara|pide|haz|necesito|encarga|busca|manda)/.test(asked)) {
    const [opened] = outputs(turn, 'work.request')
    if (!opened) return use('work.request', { text: question })
    return say(`He abierto la tarea «${opened.title}». La reparte el orquestador.`)
  }
  if (has('documents.search') && keywords(question) !== question && asked.length > 12)
    return lookUp(turn, question, say)
  return say(
    'Ahora mismo contesto con el modelo simulado, así que solo entiendo preguntas sencillas: quién se encarga de algo, qué dice un documento, cómo van las tareas o un encargo que empiece por «prepara».',
  )
}
