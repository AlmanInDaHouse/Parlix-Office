/**
 * pnpm demo:task ["lo que necesitas"]
 *
 * Asks the orchestrator for something as Marta would, through the API of `pnpm dev`, and tells how it goes
 * while it is done in the office. It is how to ask for work until there is a page for it (spec 205).
 */
import { setTimeout as wait } from 'node:timers/promises'
import type { TaskParty } from '@office/contracts/api'
import { ApiError, ORGANIZATION_HEADER, TaskCard, TaskDetail } from '@office/contracts/api'
import { brisaNorte } from '@office/testkit'
import type * as z from 'zod'
import { loadConfig, loadEnvFile } from '../src/config.ts'
import { DEV_ENTRY_PATH } from '../src/seed/dev-entry.ts'

loadEnvFile(new URL('../../../.env.local', import.meta.url))
const { apiPort, webPort } = loadConfig()
const api = `http://127.0.0.1:${apiPort}`

const EXAMPLE = 'Prepara una oferta de climatización para una oficina de 90 m² en planta baja.'
const STATUS: Partial<Record<TaskCard['status'], string>> = {
  waiting_person: 'Espera a una persona.',
  stuck: 'Se ha quedado atascada.',
  budget_stopped: 'Se ha parado al llegar a un tope de gasto.',
  done: 'Terminada.',
  failed: 'No ha podido ser.',
  cancelled: 'Cancelada.',
}

async function enter(): Promise<string> {
  const response = await fetch(`${api}${DEV_ENTRY_PATH}`, { redirect: 'manual' })
  const cookies = response.headers.getSetCookie().map((cookie) => cookie.split(';')[0])
  if (cookies.length === 0) throw new Error('No se puede entrar. ¿Está en marcha pnpm dev?')
  return cookies.join('; ')
}

async function call<S extends z.ZodType>(
  cookie: string,
  path: string,
  format: S,
  body?: object,
): Promise<z.output<S>> {
  const response = await fetch(`${api}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      cookie,
      origin: `http://localhost:${webPort}`,
      'content-type': 'application/json',
      [ORGANIZATION_HEADER]: brisaNorte.id,
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  const answer: unknown = await response.json()
  if (!response.ok) {
    const failure = ApiError.safeParse(answer)
    throw new Error(failure.data?.error.message ?? `La API contesta ${response.status}`)
  }
  return format.parse(answer)
}

const nameOf = (party: TaskParty | null) => party?.label ?? 'Parlix'

async function follow(cookie: string, taskId: string) {
  const told = new Set<string>()
  const tell = (key: string, text: string) => {
    if (!told.has(key)) console.info(text)
    told.add(key)
  }
  for (;;) {
    const { task, steps, questions, result } = await call(
      cookie,
      `/api/tasks/${taskId}`,
      TaskDetail,
    )
    for (const { id, by, title, status, summary } of steps) {
      tell(id, `· ${nameOf(by)}: ${title}`)
      if (summary && ['done', 'failed'].includes(status)) tell(`${id} end`, `    ${summary}`)
    }
    for (const { id, text, status } of questions) if (status === 'pending') tell(id, `¿? ${text}`)
    const ending = STATUS[task.status]
    if (ending) {
      console.info(`\n${ending}${result ? `\n${result}` : ''}`)
      return
    }
    await wait(500)
  }
}

try {
  const cookie = await enter()
  const text = process.argv.slice(2).join(' ').trim() || EXAMPLE
  console.info(`Marta pide: ${text}\nMíralo en http://localhost:${webPort}\n`)
  const { id } = await call(cookie, '/api/tasks', TaskCard, { text, budgetUsd: null })
  await follow(cookie, id)
} catch (error) {
  const { message, cause } = error as Error & { cause?: { code?: string } }
  const isOff = cause?.code === 'ECONNREFUSED'
  console.error(isOff ? 'La API no contesta. Arráncala en otra terminal con pnpm dev' : message)
  process.exit(1)
}
