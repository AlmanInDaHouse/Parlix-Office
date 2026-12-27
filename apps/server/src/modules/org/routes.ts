import { peopleEndpoints, sessionEndpoints } from '@office/contracts/api'
import type { Auth } from '../../accounts/index.ts'
import type { Accounts } from '../../db/index.ts'
import { type Api, DONE } from '../../http/api.ts'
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
  api.signedIn(sessionEndpoints.getSession, { company: 'optional' }, (_input, call, identity) =>
    api.sessionOf(identity, call.organizationId),
  )

  api.signedIn(sessionEndpoints.createOrganization, {}, async ({ body }, _call, identity) =>
    api.sessionOf(identity, await createCompany(accounts, identity, body.name)),
  )

  api.signedIn(sessionEndpoints.switchOrganization, {}, async ({ body }, _call, identity) => {
    await switchCompany(accounts, identity, body.organizationId)
    return api.sessionOf(identity, body.organizationId)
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

  api.signedIn(peopleEndpoints.acceptInvitation, {}, async ({ params }, _call, identity) => {
    await acceptInvitation(accounts, identity, params.invitationId)
    return DONE
  })
}
