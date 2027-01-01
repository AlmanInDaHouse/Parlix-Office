import type { Person } from '@office/contracts/api'
import { eq } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { placement } from './tables.ts'

/** Where the desk of each person is in the plan of today, by their record. */
export async function listSeats(tx: OrgTx): Promise<Map<string, NonNullable<Person['seat']>>> {
  const rows = await tx.select().from(placement).where(eq(placement.subjectType, 'person'))
  return new Map(
    rows.map(({ subjectId, floorId, roomId, objectId }) => [
      subjectId,
      { floorId, roomId, objectId },
    ]),
  )
}
