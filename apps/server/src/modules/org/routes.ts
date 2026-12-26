import { sessionEndpoints } from '@office/contracts/api'
import type { Auth, Identity } from '../../accounts/index.ts'
import type { Accounts } from '../../db/index.ts'
import type { Api, Call } from '../../http/api.ts'
import { ApiFailure } from '../../http/failure.ts'
import { createCompany, switchCompany } from './company.ts'

export interface OrgRoutesDependencies {
  auth: Auth
  accounts: Accounts
}

export function orgRoutes(api: Api, { auth, accounts }: OrgRoutesDependencies) {
  /** The account behind the session, which the format of the API does not carry. */
  const identityOf = async ({ request }: Call): Promise<Identity> => {
    const identity = await auth.identify(request)
    if (!identity) throw new ApiFailure('unauthenticated', 'Tienes que iniciar sesión.')
    return identity
  }

  api.signedIn(sessionEndpoints.getSession, async (_input, _call, session) => session)

  api.signedIn(sessionEndpoints.createOrganization, async ({ body }, call) => {
    await createCompany(accounts, await identityOf(call), body.name)
    return api.identify(call.request)
  })

  api.signedIn(sessionEndpoints.switchOrganization, async ({ body }, call) => {
    await switchCompany(accounts, await identityOf(call), body.organizationId)
    return api.identify(call.request)
  })
}
