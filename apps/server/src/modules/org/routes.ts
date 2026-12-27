import { peopleEndpoints, sessionEndpoints } from '@office/contracts/api'
import type { Auth, Identity } from '../../accounts/index.ts'
import type { Accounts } from '../../db/index.ts'
import { type Api, type Call, DONE } from '../../http/api.ts'
import { ApiFailure } from '../../http/failure.ts'
import { createCompany, switchCompany } from './company.ts'
import {
  acceptInvitation,
  cancelInvitation,
  createInvitation,
  listInvitations,
  previewInvitation,
} from './invitations.ts'
import { listMembers, removeMember, updateMember } from './members.ts'

export interface OrgRoutesDependencies {
  auth: Auth
  accounts: Accounts
  webOrigin: string
}

export function orgRoutes(api: Api, { auth, accounts, webOrigin }: OrgRoutesDependencies) {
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

  const managed = { permission: 'members.manage' } as const

  api.route(peopleEndpoints.listMembers, managed, async (_input, context) => ({
    members: await listMembers(accounts, context),
  }))

  api.route(peopleEndpoints.updateMember, managed, ({ params, body }, context) =>
    updateMember(accounts, context, params.userId, body),
  )

  api.route(peopleEndpoints.removeMember, managed, async ({ params }, context) => {
    await removeMember(accounts, context, params.userId)
    return DONE
  })

  api.route(peopleEndpoints.listInvitations, managed, async (_input, context) => ({
    invitations: await listInvitations(accounts, context),
  }))

  api.route(peopleEndpoints.createInvitation, managed, async ({ body }, context) => {
    await auth.limits.count('invitation/account', body.email.toLowerCase())
    return createInvitation(accounts, context, body, webOrigin)
  })

  api.route(peopleEndpoints.cancelInvitation, managed, async ({ params }, context) => {
    await cancelInvitation(accounts, context, params.invitationId)
    return DONE
  })

  api.open(peopleEndpoints.previewInvitation, ({ params }) =>
    previewInvitation(accounts, params.invitationId),
  )

  api.signedIn(peopleEndpoints.acceptInvitation, async ({ params }, call) => {
    await acceptInvitation(accounts, await identityOf(call), params.invitationId)
    return DONE
  })
}
