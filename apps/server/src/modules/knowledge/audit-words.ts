import type { AuditEntry, DocumentInput } from '@office/contracts/api'
import type { OrgTx } from '../../db/index.ts'
import { changesIn, enumerated, fromTo, quoted } from '../audit/index.ts'
import { listDepartmentCards } from '../org/index.ts'

type Details = AuditEntry['details']

const SENSITIVITY: Record<DocumentInput['sensitivity'], string> = {
  public: 'público',
  internal: 'interno',
  sensitive: 'delicado',
}

/** What is said about a document, as somebody would say it. */
export async function documentInWords(
  tx: OrgTx,
  { departmentId, sensitivity, trusted }: DocumentInput,
): Promise<Details> {
  const departments = await listDepartmentCards(tx)
  const own = departments.find((one) => one.departmentId === departmentId)
  return [
    { label: 'Departamento', value: departmentId ? (own?.name ?? 'otro') : 'todos' },
    { label: 'Contenido', value: SENSITIVITY[sensitivity] },
    { label: 'Escrito por', value: trusted ? 'gente de la empresa' : 'gente de fuera' },
  ]
}

export const offerInWords = (total: string, documents: readonly { title: string }[]): Details => {
  const titles = documents.map(({ title }) => quoted(title))
  return [
    { label: 'Total sin IVA', value: total },
    { label: 'Precios sacados de', value: enumerated(titles, 'ningún documento') },
  ]
}

export async function documentChangesInWords(
  tx: OrgTx,
  before: DocumentInput,
  after: DocumentInput,
): Promise<Details> {
  const changes = changesIn(await documentInWords(tx, before), await documentInWords(tx, after))
  if (before.title === after.title) return changes
  const title = { label: 'Título', value: fromTo(quoted(before.title), quoted(after.title)) }
  return [title, ...changes]
}
