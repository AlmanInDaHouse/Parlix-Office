import type { DepartmentCard } from '@office/contracts/api'
import { sql } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { department } from './tables.ts'

export async function listDepartmentCards(tx: OrgTx): Promise<DepartmentCard[]> {
  return tx
    .select({ departmentId: department.id, name: department.name, color: department.color })
    .from(department)
    .orderBy(sql`${department.name} COLLATE "es-x-icu"`)
}
