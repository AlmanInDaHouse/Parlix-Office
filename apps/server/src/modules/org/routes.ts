import { peopleEndpoints, sessionEndpoints } from '@office/contracts/api'
import type { Auth } from '../../accounts/index.ts'
import type { Accounts } from '../../db/accounts.ts'
import { type Api, DONE } from '../../http/api.ts'
import { createCompany, switchCompany } from './company.ts'
import {
  createDepartment,
  type DepartmentDependencies,
  deleteDepartment,
  listDepartments,
  updateDepartment,
} from './departments.ts'
import {
  acceptInvitation,
  cancelInvitation,
  createInvitation,
  listInvitations,
  previewInvitation,
} from './invitations.ts'
import { listMembers, removeMember, updateMember } from './members.ts'

export interface OrgRoutesDependencies extends DepartmentDependencies {
  auth: Auth
  accounts: Accounts
  webOrigin: string
}

export function orgRoutes(api: Api, dependencies: OrgRoutesDependencies) {
  const { auth, accounts, webOrigin } = dependencies
  const { limits } = auth

  api.signedIn(sessionEndpoints.getSession, { company: 'optional' }, (_input, call, identity) =>
    api.sessionOf(identity, call.organizationId),
  )

  api.signedIn(sessionEndpoints.createOrganization, {}, async ({ body }, _call, identity) =>
    api.sessionOf(identity, await createCompany({ accounts, limits }, identity, body.name)),
  )

  api.signedIn(sessionEndpoints.switchOrganization, {}, async ({ body }, _call, identity) => {
    await switchCompany(accounts, identity, body.organizationId)
    return api.sessionOf(identity, body.organizationId)
  })

  api.route(peopleEndpoints.listDepartments, {}, async (_input, context) => ({
    departments: await listDepartments(context, dependencies),
  }))

  api.route(peopleEndpoints.createDepartment, {}, ({ body }, context) =>
    createDepartment(context, body),
  )

  api.route(peopleEndpoints.updateDepartment, {}, ({ params, body }, context) =>
    updateDepartment(context, params.departmentId, body, dependencies),
  )

  api.route(peopleEndpoints.deleteDepartment, {}, async ({ params }, context) => {
    await deleteDepartment(context, params.departmentId, dependencies)
    return DONE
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

  api.route(peopleEndpoints.createInvitation, managed, ({ body }, context) =>
    createInvitation({ accounts, limits, webOrigin }, context, body),
  )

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
