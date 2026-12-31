import type { DepartmentCard } from '@office/contracts/api'
import type { OrgTx } from '../../db/index.ts'
import { department } from './tables.ts'

export { listMembers } from './members.ts'
export { orgRoutes } from './routes.ts'
export { sessionReader } from './session.ts'

export async function listDepartmentCards(tx: OrgTx): Promise<DepartmentCard[]> {
  return tx
    .select({ departmentId: department.id, name: department.name, color: department.color })
    .from(department)
    .orderBy(department.name)
}
