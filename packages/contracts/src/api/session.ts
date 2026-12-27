import * as z from 'zod'
import { Id } from '../common.ts'
import { endpoint } from './endpoint.ts'

export const Role = z.enum(['owner', 'admin', 'manager', 'employee', 'auditor'])
export type Role = z.infer<typeof Role>

export const Permission = z.enum([
  'office.edit',
  'departments.edit',
  'people.edit',
  'members.manage',
  'agents.edit',
  'agents.halt',
  'agents.chat',
  /** Ask the orchestrator for something, outside the chat of a department agent. */
  'tasks.request',
  /** Read tasks, documents and mails: the words, not just the movement in the office. */
  'work.read',
  'approvals.decide',
  'budget.edit',
  'devices.edit',
  'knowledge.edit',
  'realview.see',
  'audit.read',
])
export type Permission = z.infer<typeof Permission>

/** `departmentIds: null` means the whole company. An empty list never appears: it is no grant. */
export const PermissionGrant = z.strictObject({
  permission: Permission,
  departmentIds: z.array(Id).min(1).nullable(),
})
export type PermissionGrant = z.infer<typeof PermissionGrant>

export const OrganizationRef = z.strictObject({ id: Id, name: z.string(), slug: z.string() })
export type OrganizationRef = z.infer<typeof OrganizationRef>

export const Session = z.strictObject({
  user: z.strictObject({ id: Id, name: z.string(), email: z.email() }),
  /**
   * The company the request is for or, when it does not say, the one chosen last: that is how a page
   * finds out where to start. Null until one is created or joined.
   */
  organization: OrganizationRef.nullable(),
  /** Every company this account belongs to, to switch between them. */
  organizations: z.array(OrganizationRef),
  role: Role.nullable(),
  /** The record of the person behind this account, when there is one. */
  personId: Id.nullable(),
  grants: z.array(PermissionGrant),
  /** Which model answers. The interface says so clearly while it is the simulated one. */
  models: z.enum(['simulated', 'live']),
})
export type Session = z.infer<typeof Session>

/** Only for showing or hiding things. The server checks again, always. */
export function can(
  session: Pick<Session, 'grants'>,
  permission: Permission,
  departmentId: string | null = null,
) {
  return session.grants.some(
    (grant) =>
      grant.permission === permission &&
      (grant.departmentIds === null ||
        (departmentId !== null && grant.departmentIds.includes(departmentId))),
  )
}

export const sessionEndpoints = {
  getSession: endpoint({
    access: 'account',
    method: 'get',
    path: '/api/session',
    summary: 'Quién ha entrado, en qué empresa y qué puede hacer',
    response: Session,
  }),
  createOrganization: endpoint({
    access: 'account',
    method: 'post',
    path: '/api/organizations',
    summary: 'Crea una empresa con su orquestador. Quien la crea queda como propietario',
    body: z.strictObject({ name: z.string().trim().min(1).max(120) }),
    response: Session,
  }),
  switchOrganization: endpoint({
    access: 'account',
    method: 'put',
    path: '/api/session/organization',
    summary: 'Elige con qué empresa se empieza, para quien pertenece a varias',
    body: z.strictObject({ organizationId: Id }),
    response: Session,
  }),
}
