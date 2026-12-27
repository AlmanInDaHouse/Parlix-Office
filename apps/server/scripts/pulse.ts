/**
 * pnpm demo:pulse — changes agents straight in the database, from another process and without going
 * through the API. If the office moves, the whole thread works: database → event → SSE → scene.
 */
import { existsSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { brisaNorte } from '@office/testkit'
import { loadConfig } from '../src/config.ts'
import { openDatabase } from '../src/db/index.ts'
import { type AgentStateChange, setAgentState } from '../src/modules/agents/index.ts'

const envFile = new URL('../../../.env.local', import.meta.url)
if (existsSync(envFile)) process.loadEnvFile(envFile)

const find = <T extends { name: string }>(list: T[], name: string) => {
  const found = list.find((item) => item.name.startsWith(name))
  if (!found) throw new Error(`No existe ${name} en la empresa de ejemplo`)
  return found
}
const orchestrator = find(brisaNorte.agents, 'Orquestador')
const support = find(brisaNorte.agents, 'Agente de atención')
const marketing = find(brisaNorte.agents, 'Agente de marketing')
const laura = find(brisaNorte.people, 'Laura')
const actor = { type: 'system' as const, id: null, label: 'Prueba del hilo' }
const desk = { kind: 'desk' as const }

type Step = Omit<AgentStateChange, 'actor'>
const steps: Step[] = [
  { agentId: support.id, state: 'working', place: desk, detail: 'Prueba: leo un correo' },
  {
    agentId: orchestrator.id,
    state: 'working',
    place: { kind: 'visiting', type: 'agent', id: marketing.id },
    detail: 'Prueba: paso el trabajo a marketing',
  },
  { agentId: support.id, state: 'waiting_approval', place: desk, detail: 'Prueba: espero permiso' },
  { agentId: marketing.id, state: 'working', place: desk, detail: 'Prueba: preparo la oferta' },
  {
    agentId: orchestrator.id,
    state: 'working',
    place: { kind: 'visiting', type: 'person', id: laura.id },
    detail: 'Prueba: le dejo una tarjeta a Laura',
  },
  {
    agentId: orchestrator.id,
    state: 'waiting_person',
    place: desk,
    detail: 'Prueba: espero a una persona',
  },
  { agentId: marketing.id, state: 'done', place: desk },
  { agentId: support.id, state: 'idle', place: desk },
  { agentId: marketing.id, state: 'idle', place: desk },
  { agentId: orchestrator.id, state: 'idle', place: desk },
]

const pause = Number(process.argv[2] ?? 2500)
const database = openDatabase(loadConfig().database)
try {
  for (const step of steps) {
    const event = await database.withOrg(brisaNorte.id, (tx) =>
      setAgentState(tx, { ...step, actor }),
    )
    const name = brisaNorte.agents.find((agent) => agent.id === step.agentId)?.name
    console.info(event ? `#${event.seq} ${name}: ${step.state}` : `${name}: sin cambios`)
    await wait(pause)
  }
} finally {
  await database.close()
}
