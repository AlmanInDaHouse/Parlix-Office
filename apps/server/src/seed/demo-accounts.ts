import type { Role } from '@office/contracts/api'
import { brisaNorte } from '@office/testkit'
import { hashPassword } from 'better-auth/crypto'
import { account, member, user } from '../accounts/tables.ts'
import { type Config, isLocalDatabase } from '../config.ts'
import type { Accounts } from '../db/accounts.ts'
import { departmentManager } from '../modules/org/tables.ts'
import { linkRecord } from '../modules/people/index.ts'

/** Everybody knows it: docs/ESTADO.md tells it so that anybody can try the example company. */
export const DEMO_PASSWORD = 'brisa-norte'

interface DemoAccount {
  name: string
  email: string
  role: Role
  personId: string | null
  /** Departments they run. */
  manages: string[]
}

/** One for each thing that an account can be, except administrator. */
export const DEMO_ACCOUNTS: DemoAccount[] = [
  ofPerson('marta.quiroga@brisanorte.example', 'owner'),
  ofPerson('laura.benitez@brisanorte.example', 'employee'),
  ofPerson('nuria.campos@brisanorte.example', 'manager'),
  // From outside the company: an account does not need a record.
  {
    name: 'Irene Vidal',
    email: 'irene.vidal@brisanorte.example',
    role: 'auditor',
    personId: null,
    manages: [],
  },
]

function ofPerson(email: string, role: Role): DemoAccount {
  const found = brisaNorte.people.find((person) => person.email === email)
  if (!found) throw new Error(`No hay ninguna ficha de ejemplo con el correo ${email}`)
  const manages = role === 'manager' && found.departmentId ? [found.departmentId] : []
  return { name: found.name, email, role, personId: found.id, manages }
}

/**
 * Accounts to enter the example company, already confirmed. One that exists is left as it is, also
 * when it has changed its password or it is no longer in the company.
 */
export async function seedDemoAccounts(config: Config['database'], accounts: Accounts) {
  if (!isLocalDatabase(config)) {
    throw new Error(
      `Me niego a crear las cuentas de ejemplo en ${config.host}: su contraseña la conoce cualquiera`,
    )
  }
  await accounts.withOrg(brisaNorte.id, async (tx) => {
    for (const { name, email, role, personId, manages } of DEMO_ACCOUNTS) {
      const [created] = await tx
        .insert(user)
        .values({ name, email, emailVerified: true })
        .onConflictDoNothing()
        .returning({ id: user.id })
      if (!created) continue
      const userId = created.id
      const password = await hashPassword(DEMO_PASSWORD)
      await tx
        .insert(account)
        .values({ userId, providerId: 'credential', accountId: userId, password })
      await tx.insert(member).values({ organizationId: tx.orgId, userId, role })
      await linkRecord(tx, userId, personId)
      if (manages.length > 0) {
        await tx
          .insert(departmentManager)
          .values(manages.map((departmentId) => ({ departmentId, userId })))
      }
    }
  })
}
