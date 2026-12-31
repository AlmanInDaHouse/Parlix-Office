import type { MyPersonInput, MyRecord, Session } from '@office/contracts/api'
import { desc, eq } from 'drizzle-orm'
import type * as z from 'zod'
import type { OrgTx } from '../../db/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { type DirectoryEntry, readDirectory } from './directory.ts'
import { findToChange, saveRecord } from './manage.ts'
import { type PeopleDependencies, readPeople } from './records.ts'
import { type FoundBy, person, personLookup } from './tables.ts'
import { changingPeople } from './turn.ts'

export interface MyRecordDependencies extends Pick<PeopleDependencies, 'departments' | 'seats'> {
  /** What the tasks are called, among these, that somebody can read. The rest are not in it. */
  taskTitles(
    tx: OrgTx,
    who: Session,
    taskIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>>
}

/** What each thing that agents get is called and what it is for. What is not here does not compile. */
const SEEN: { [K in keyof DirectoryEntry]: { field: string; usedFor: string } } = {
  personId: { field: 'Identificador', usedFor: 'Para no confundirte con otra persona.' },
  name: { field: 'Nombre', usedFor: 'Para saber a quién se entrega un trabajo.' },
  jobTitle: {
    field: 'Puesto',
    usedFor: 'Para encontrarte cuando hace falta alguien que haga eso.',
  },
  department: {
    field: 'Departamento',
    usedFor: 'Para encontrarte entre la gente de tu departamento.',
  },
  responsibilities: {
    field: 'Responsabilidad',
    usedFor: 'Para decidir qué trabajos te llegan. Nada más lo decide.',
  },
  schedule: { field: 'Horario', usedFor: 'Para saber cuándo puedes atender algo.' },
  channel: { field: 'Canal', usedFor: 'Para decir cómo hablar contigo.' },
}

/** What there is about a person and no tool gives. */
const NEVER_SEEN = [
  'El correo con el que entras, si no lo pones como canal, y qué puede hacer tu cuenta.',
  'Cómo es tu figura en la oficina.',
  'Qué agentes han consultado tu ficha.',
]

const REASONS: Record<FoundBy, string> = {
  responsibility: 'Por una responsabilidad que tienes declarada.',
  job_title: 'Por tu puesto.',
  name: 'Por tu nombre.',
  department: 'Por tu departamento.',
}
/** The latest. Nobody reads more, and they are not counted either. */
const LOOKUPS_MAX = 200

export async function readMyRecord(
  tx: OrgTx,
  session: Session,
  dependencies: MyRecordDependencies,
): Promise<MyRecord> {
  const personId = ownRecord(session)
  const is = eq(person.id, personId)
  const [own] = await readPeople(tx, { session, accounts: [] }, dependencies, is)
  const [entry] = await readDirectory(tx, await dependencies.departments(tx), is)
  if (!own || !entry) throw withoutRecord()
  const lookups = await tx
    .select()
    .from(personLookup)
    .where(eq(personLookup.personId, personId))
    .orderBy(desc(personLookup.at), desc(personLookup.id))
    .limit(LOOKUPS_MAX)
  const taskIds = new Set(lookups.flatMap(({ taskId }) => taskId ?? []))
  const titles = await dependencies.taskTitles(tx, session, [...taskIds])
  return {
    person: own,
    seenByAgents: inRows(entry),
    neverSeen: NEVER_SEEN,
    lookups: lookups.map(({ at, agentName, taskId, foundBy }) => ({
      at: at.toISOString(),
      agentName,
      taskTitle: titles.get(taskId ?? '') ?? null,
      reason: REASONS[foundBy],
    })),
  }
}

/** Everything but the department. Neither does it need any permission: it is theirs. */
export function updateMyRecord(
  context: OrgContext,
  { basedOn, acknowledgedFindings, ...input }: z.output<typeof MyPersonInput>,
  dependencies: MyRecordDependencies,
): Promise<MyRecord> {
  return changingPeople(context, async (tx, now) => {
    const row = await findToChange(tx, ownRecord(now.session))
    const change = { ...input, departmentId: row.departmentId }
    await saveRecord(tx, now, row, { basedOn, acknowledgedFindings, input: change }, dependencies)
    return readMyRecord(tx, now.session, dependencies)
  })
}

/** Each value as the agent gets it, one in each row. Where it gets nothing, neither is anything said. */
const inRows = (entry: DirectoryEntry): MyRecord['seenByAgents'] =>
  (Object.keys(SEEN) as (keyof DirectoryEntry)[]).flatMap((key) => {
    const value = entry[key]
    const values = Array.isArray(value) && value.length > 0 ? value : [value]
    return values.map((one) => ({ ...SEEN[key], value: typeof one === 'string' ? one : '' }))
  })

function ownRecord({ personId }: Session): string {
  if (!personId) throw withoutRecord()
  return personId
}
const withoutRecord = () =>
  new ApiFailure(
    'not_found',
    'Tu cuenta no tiene ficha en esta empresa. Si te hace falta, pídesela a quien la administra.',
  )
