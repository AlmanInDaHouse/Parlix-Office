import type { OrgTx } from '../../db/index.ts'
import { listDepartmentCards } from '../org/index.ts'

/** What a department is called, or null when this company has none with that id. */
export async function nameOfDepartment(tx: OrgTx, departmentId: string): Promise<string | null> {
  const departments = await listDepartmentCards(tx)
  return departments.find((one) => one.departmentId === departmentId)?.name ?? null
}
