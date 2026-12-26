import { Permission, type Session } from '@office/contracts/api'
import { brisaNorte } from '@office/testkit'
import type { SessionResolver } from './context.ts'

/**
 * PHASE 0 ONLY. There are no accounts yet, so every request is the owner of the example company. The
 * server only listens on this computer meanwhile. Phase 2 replaces it with real sessions.
 */
export function devSession(models: Session['models']): SessionResolver {
  const organization = { id: brisaNorte.id, name: brisaNorte.name, slug: brisaNorte.slug }
  const session: Session = {
    user: { id: 'demo', name: 'Modo demo, sin cuentas', email: 'demo@brisanorte.example' },
    organization,
    organizations: [organization],
    role: 'owner',
    personId: null,
    grants: Permission.options.map((permission) => ({ permission, departmentIds: null })),
    models,
  }
  return async () => session
}
