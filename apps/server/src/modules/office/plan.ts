import type { EventActor, OfficePlan, PlacedObject, PlanSubject } from '@office/contracts'
import type { PlanVersion, PlanVersionInfo, SavePlanRequest } from '@office/contracts/api'
import { desc, eq, sql } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { ApiFailure } from '../../http/failure.ts'
import { listAgentsLive } from '../agents/index.ts'
import { writeAudit } from '../audit/index.ts'
import { listPersonCards } from '../people/index.ts'
import { floorPlan, placement } from './tables.ts'

type PlanRow = typeof floorPlan.$inferSelect

const infoColumns = {
  version: floorPlan.version,
  savedAt: floorPlan.savedAt,
  savedBy: floorPlan.savedBy,
  note: floorPlan.note,
}
const toInfo = (row: Pick<PlanRow, keyof typeof infoColumns>): PlanVersionInfo => ({
  version: row.version,
  savedAt: row.savedAt.toISOString(),
  savedBy: row.savedBy,
  note: row.note,
})

export async function readCurrentPlan(tx: OrgTx): Promise<PlanVersion | null> {
  const [row] = await tx.select().from(floorPlan).orderBy(desc(floorPlan.version)).limit(1)
  return row ? { info: toInfo(row), plan: row.plan } : null
}

export async function listPlanVersions(tx: OrgTx): Promise<PlanVersionInfo[]> {
  const rows = await tx.select(infoColumns).from(floorPlan).orderBy(desc(floorPlan.version))
  return rows.map(toInfo)
}

export async function readPlanVersion(tx: OrgTx, version: number): Promise<PlanVersion> {
  const [row] = await tx.select().from(floorPlan).where(eq(floorPlan.version, version))
  if (!row) throw new ApiFailure('not_found', 'Esa versión de la planta no existe.')
  return { info: toInfo(row), plan: row.plan }
}

/** Always adds a version. If somebody saved after `baseVersion`, it refuses instead of overwriting. */
export async function savePlan(
  tx: OrgTx,
  request: SavePlanRequest,
  savedBy: EventActor,
): Promise<PlanVersionInfo> {
  const current = await lockCurrentVersion(tx)
  if (current !== request.baseVersion) {
    throw new ApiFailure(
      'conflict',
      'Alguien ha guardado la planta mientras la editabas. Recárgala para no pisar sus cambios.',
    )
  }
  await refuseStrangers(tx, request.plan)

  const [saved] = await tx
    .insert(floorPlan)
    .values({ version: (current ?? 0) + 1, plan: request.plan, note: request.note, savedBy })
    .returning()
  if (!saved) throw new Error('La planta no se ha guardado')
  await replacePlacements(tx, saved.version, request.plan)
  await writeAudit(tx, {
    actor: savedBy,
    action: 'plan.saved',
    subject: { type: 'floor_plan', id: null, label: request.plan.name },
    data: { version: saved.version, note: request.note },
  })
  return toInfo(saved)
}

/** Saves an old version as a new one, without whoever has left the company since then. */
export async function restorePlanVersion(
  tx: OrgTx,
  version: number,
  savedBy: EventActor,
): Promise<PlanVersionInfo> {
  const { plan } = await readPlanVersion(tx, version)
  const baseVersion = await lockCurrentVersion(tx)
  const known = await readSubjects(tx)
  const { plan: clean, removed } = withoutSubjects(plan, (ref) => !known.has(keyOf(ref)))
  const missing = removed === 1 ? '1 elemento que ya no existe' : `${removed} que ya no existen`
  const note = `Recuperada la versión ${version}${removed > 0 ? `, sin ${missing}` : ''}`
  return savePlan(tx, { plan: clean, baseVersion, note }, savedBy)
}

/**
 * For whoever deletes a person, an agent or a device: takes them off the floor in the same
 * transaction, so the current plan never points to someone who does not exist.
 */
export async function removeFromPlan(
  tx: OrgTx,
  subject: PlanSubject & { label?: string },
  savedBy: EventActor,
): Promise<PlanVersionInfo | null> {
  const baseVersion = await lockCurrentVersion(tx)
  const current = await readCurrentPlan(tx)
  if (!current) return null
  const { plan, removed } = withoutSubjects(current.plan, (ref) => keyOf(ref) === keyOf(subject))
  if (removed === 0) return null
  const note = `Sale de la planta: ${subject.label ?? 'un elemento borrado'}`
  return savePlan(tx, { plan, baseVersion, note }, savedBy)
}

/** Two people saving at once: the second waits here and then finds the version of the first. */
async function lockCurrentVersion(tx: OrgTx): Promise<number | null> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('floor_plan'), hashtext(${tx.orgId}))`)
  const [latest] = await tx
    .select({ version: floorPlan.version })
    .from(floorPlan)
    .orderBy(desc(floorPlan.version))
    .limit(1)
  return latest?.version ?? null
}

const keyOf = (ref: PlanSubject) => `${ref.type}:${ref.id}`

/** Everyone who can have a place on the floor. Devices join when the inventory exists (phase 6). */
async function readSubjects(tx: OrgTx): Promise<Set<string>> {
  const agents = await listAgentsLive(tx)
  const people = await listPersonCards(tx)
  return new Set([
    ...agents.map((agent) => keyOf({ type: 'agent', id: agent.agentId })),
    ...people.map((person) => keyOf({ type: 'person', id: person.personId })),
  ])
}

const SUBJECT_NAME = { agent: 'un agente', person: 'una persona', device: 'un equipo' }

/** A reference is only an id inside a JSON: no foreign key stops it from pointing anywhere. */
async function refuseStrangers(tx: OrgTx, plan: OfficePlan) {
  const known = await readSubjects(tx)
  const issues = plan.floors.flatMap((floor, f) =>
    floor.objects.flatMap(({ ref }, o) =>
      ref && !known.has(keyOf(ref))
        ? {
            path: ['plan', 'floors', f, 'objects', o, 'ref'],
            message: `Apunta a ${SUBJECT_NAME[ref.type]} que no existe en la empresa`,
          }
        : [],
    ),
  )
  if (issues.length > 0) {
    throw new ApiFailure('invalid', 'La planta coloca a alguien que no está en la empresa.', issues)
  }
}

/** A figure goes away with whom it stands for; furniture stays, without an owner. */
function withoutSubjects(plan: OfficePlan, isGone: (ref: PlanSubject) => boolean) {
  let removed = 0
  const clean = (object: PlacedObject): PlacedObject[] => {
    if (!object.ref || !isGone(object.ref)) return [object]
    removed++
    return object.piece.startsWith('avatar.') ? [] : [{ ...object, ref: null }]
  }
  const floors = plan.floors.map((floor) => ({ ...floor, objects: floor.objects.flatMap(clean) }))
  return { plan: { ...plan, floors }, removed }
}

async function replacePlacements(tx: OrgTx, version: number, plan: OfficePlan) {
  await tx.delete(placement)
  const rows = plan.floors.flatMap((floor) =>
    floor.objects.flatMap((object) =>
      object.ref
        ? {
            subjectType: object.ref.type,
            subjectId: object.ref.id,
            planVersion: version,
            floorId: floor.id,
            roomId: object.roomId,
            objectId: object.id,
          }
        : [],
    ),
  )
  if (rows.length > 0) await tx.insert(placement).values(rows)
}
