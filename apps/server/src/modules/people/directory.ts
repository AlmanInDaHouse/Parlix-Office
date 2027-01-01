import type { DataUsed, ToolInput, ToolOutput } from '@office/contracts'
import type { DepartmentCard } from '@office/contracts/api'
import { inArray, type SQL, sql } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { listDuties } from './duties.ts'
import { readRows } from './records.ts'
import { channelInWords, scheduleInWords } from './schedule.ts'
import { type FoundBy, person, personLookup } from './tables.ts'
import { labelOf } from './texts.ts'

/** Everything that an agent can get to know of a person. */
export type DirectoryEntry = ToolOutput<'directory.find'>['people'][number]

/** Whose turn it is. It comes from the turn, never from what the model writes. */
export interface DirectoryTurn {
  agent: { id: string; name: string }
  taskId: string | null
  /** `listDepartmentCards`, which this module cannot reach. */
  departments: readonly DepartmentCard[]
}

/**
 * What agents get of each person, by name. The tool gives it as it comes out of here, and «mi ficha» shows
 * it to its owner as it comes out of here (R19): if each of them made its own, one day they would not say
 * the same.
 */
export async function readDirectory(
  tx: OrgTx,
  departments: readonly DepartmentCard[],
  which?: SQL,
): Promise<DirectoryEntry[]> {
  const nameOf = new Map(departments.map(({ departmentId, name }) => [departmentId, name]))
  return (await readRows(tx, which)).map((row) => ({
    personId: row.id,
    name: row.name,
    jobTitle: row.jobTitle,
    department: nameOf.get(row.departmentId ?? '') ?? null,
    responsibilities: row.duties.map(({ name }) => name),
    schedule: scheduleInWords(row.schedule),
    channel: channelInWords(row.channel),
  }))
}

/** Nobody needs more to know whom to ask, and each of them finds out that they have been looked up. */
const FOUND_MAX = 10

/** What is declared counts more than being next to it. How somebody works does not count, nor is it known. */
const WEIGHT: Record<FoundBy, number> = { responsibility: 4, name: 3, job_title: 2, department: 1 }
const BEST_FIRST: readonly FoundBy[] = ['responsibility', 'name', 'job_title', 'department']

/**
 * `directory.find`: who has to do with something. If somebody has to do with all of it, only they come out;
 * if nobody does, whoever has to do with a part. It writes down, in the same transaction, whom the agent
 * has been told about, so it cannot run in one that only reads.
 */
export async function findInDirectory(
  tx: OrgTx,
  { agent, taskId, departments }: DirectoryTurn,
  { query }: ToolInput<'directory.find'>,
): Promise<{ output: ToolOutput<'directory.find'>; dataUsed: DataUsed[] }> {
  const entries = await readDirectory(tx, departments)
  const described = new Map(
    (await listDuties(tx)).map(({ name, description }) => [name, `${name} ${description ?? ''}`]),
  )
  const textsOf = (entry: DirectoryEntry): Record<FoundBy, string> => ({
    responsibility: entry.responsibilities.map((name) => described.get(name) ?? name).join(' '),
    name: entry.name,
    job_title: entry.jobTitle ?? '',
    department: entry.department ?? '',
  })
  const texts = entries.map((entry) => ({ entry, texts: textsOf(entry) }))
  const rootsOf = await rootsIn(tx, [query, ...texts.flatMap(({ texts }) => Object.values(texts))])
  const asked = rootsOf(query)

  const hits = texts.flatMap(({ entry, texts }) => {
    const places = BEST_FIRST.map((foundBy) => {
      const said = rootsOf(texts[foundBy])
      return { foundBy, matched: [...asked].filter((root) => said.has(root)) }
    }).filter(({ matched }) => matched.length > 0)
    const [best] = places.toSorted((one, other) => other.matched.length - one.matched.length)
    if (!best) return []
    const weightOf = (root: string) =>
      Math.max(...places.map((p) => (p.matched.includes(root) ? WEIGHT[p.foundBy] : 0)))
    const matched = [...new Set(places.flatMap((place) => place.matched))]
    const score = matched.reduce((sum, root) => sum + weightOf(root), 0)
    return { entry, foundBy: best.foundBy, isComplete: matched.length === asked.size, score }
  })
  const complete = hits.filter(({ isComplete }) => isComplete)
  // Those with the same score stay as they came, by name.
  const ranked = (complete.length > 0 ? complete : hits)
    .toSorted((one, other) => other.score - one.score)
    .slice(0, FOUND_MAX)
  const here = await keepHere(
    tx,
    ranked.map(({ entry }) => entry.personId),
  )
  const found = ranked.filter(({ entry }) => here.has(entry.personId))

  if (found.length > 0) {
    await tx.insert(personLookup).values(
      found.map(({ entry, foundBy }) => ({
        personId: entry.personId,
        agentId: agent.id,
        agentName: agent.name,
        taskId,
        foundBy,
      })),
    )
  }
  return {
    output: { people: found.map(({ entry }) => entry) },
    dataUsed: found.map(({ entry }) => ({
      kind: 'person',
      id: entry.personId,
      label: labelOf(entry.name),
      sensitivity: 'internal',
      trusted: true,
    })),
  }
}

/**
 * Which of these are still here, and nobody deletes them until the transaction ends. Somebody who is being
 * deleted right now is not here any more: to wait to know would be to keep waiting whoever deletes them, who has
 * to erase what this same agent knows of them.
 */
async function keepHere(tx: OrgTx, personIds: readonly string[]): Promise<Set<string>> {
  if (personIds.length === 0) return new Set()
  const rows = await tx
    .select({ id: person.id })
    .from(person)
    .where(inArray(person.id, [...personIds]))
    .for('key share', { skipLocked: true })
  return new Set(rows.map(({ id }) => id))
}

/**
 * Without accents, because people leave them out. Postgres then stops knowing «reclamacion» for what it is,
 * but not «reclamaciones», so those go in the plural.
 */
const wordsOf = (text: string): string[] =>
  (
    text
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).map((word) => word.replace(/ion$/, 'iones'))

/** The roots of the words of a text, as Postgres knows them: «cierra» and «cierre», «ventas» and «venta». */
async function rootsIn(tx: OrgTx, texts: readonly string[]) {
  const words = [...new Set(texts.flatMap(wordsOf))]
  const { rows } = await tx.execute<{ word: string; roots: string[] }>(sql`
    SELECT word, tsvector_to_array(to_tsvector('spanish', word)) AS roots
    FROM unnest(${sql.param(words)}::text[]) AS word`)
  const roots = new Map(rows.map(({ word, roots }) => [word, roots]))
  return (text: string) => new Set(wordsOf(text).flatMap((word) => roots.get(word) ?? []))
}
