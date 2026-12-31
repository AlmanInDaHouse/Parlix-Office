import * as z from 'zod'
import { Avatar } from '../avatar.ts'
import { HexColor, Id, IsoDateTime } from '../common.ts'
import { PROFILE_TEXT_MAX } from '../profile-text.ts'
import { Done, endpoint } from './endpoint.ts'
import { Role } from './session.ts'

const Name = z.string().trim().min(1).max(120)
const ShortText = z.string().trim().max(PROFILE_TEXT_MAX)

// --- Departments -----------------------------------------------------------------------------

export const Department = z.strictObject({
  id: Id,
  name: Name,
  color: HexColor,
  description: ShortText.nullable(),
  managers: z.array(z.strictObject({ userId: Id, name: z.string() })),
  peopleCount: z.int().min(0),
  agentCount: z.int().min(0),
})
export type Department = z.infer<typeof Department>

export const DepartmentInput = z.strictObject({
  /** It is written on the floor of its room, so it is as long as the name of a room can be. */
  name: Name.max(80),
  color: HexColor,
  description: ShortText.nullable(),
})
export type DepartmentInput = z.infer<typeof DepartmentInput>

/**
 * Findings of `checkProfileText` that the person has read and says do not apply. Without it, a text
 * with findings is refused with `sensitive_text`. It is written to the audit log.
 */
const acknowledgedFindings = z.boolean().default(false)

// --- Responsibilities ------------------------------------------------------------------------

/** What someone is in charge of («cierre de ventas»). The only thing handoffs are routed by. */
export const Responsibility = z.strictObject({
  id: Id,
  name: Name,
  description: ShortText.nullable(),
  departmentId: Id.nullable(),
  personIds: z.array(Id),
})
export type Responsibility = z.infer<typeof Responsibility>

export const ResponsibilityInput = z.strictObject({
  name: Name,
  description: ShortText.nullable(),
  departmentId: Id.nullable(),
  acknowledgedFindings,
})
export type ResponsibilityInput = z.input<typeof ResponsibilityInput>

// --- People ----------------------------------------------------------------------------------

const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)

export const Schedule = z.strictObject({
  timezone: z.string().min(1).max(60),
  /** 1 is Monday, 7 is Sunday. */
  days: z
    .array(z.strictObject({ day: z.int().min(1).max(7), from: TimeOfDay, to: TimeOfDay }))
    .max(14),
})
export type Schedule = z.infer<typeof Schedule>

export const ContactChannel = z.strictObject({
  kind: z.enum(['office', 'mail', 'phone', 'chat']),
  value: z.string().trim().max(160),
})
export type ContactChannel = z.infer<typeof ContactChannel>

export const Person = z
  .strictObject({
    id: Id,
    name: Name,
    jobTitle: ShortText.nullable(),
    departmentId: Id.nullable(),
    responsibilityIds: z.array(Id),
    schedule: Schedule.nullable(),
    channel: ContactChannel.nullable(),
    avatar: Avatar,
    /** A record can exist before the person has an account, or without one forever. Everybody sees it. */
    hasAccount: z.boolean(),
    /**
     * Only for whoever manages accounts, whoever can change this record and the person themselves. Null
     * for everybody else, and when there is none.
     */
    account: z.strictObject({ userId: Id, email: z.email(), role: Role }).nullable(),
    /** Derived from the current plan: where their desk is. */
    seat: z.strictObject({ floorId: Id, roomId: Id.nullable(), objectId: Id }).nullable(),
    updatedAt: IsoDateTime,
  })
  .refine(({ hasAccount, account }) => hasAccount || account === null, {
    path: ['hasAccount'],
    message: 'Si se enseña su cuenta, es que la tiene',
  })
export type Person = z.infer<typeof Person>

const personFields = {
  name: Name,
  jobTitle: ShortText.nullable(),
  responsibilityIds: z.array(Id).max(20),
  schedule: Schedule.nullable(),
  channel: ContactChannel.nullable(),
  avatar: Avatar,
}
export const PersonInput = z.strictObject({
  ...personFields,
  departmentId: Id.nullable(),
  acknowledgedFindings,
})
export type PersonInput = z.input<typeof PersonInput>

/**
 * The `updatedAt` of the record as whoever changes it had it in front. If it has changed since then,
 * `conflict`: one that somebody left open would bring back what its owner had put right, and neither
 * of them would know.
 */
const basedOn = IsoDateTime

export const PersonChange = z.strictObject({ ...PersonInput.shape, basedOn })
export type PersonChange = z.input<typeof PersonChange>

/** Each person corrects their own record; the department is the only thing others decide. */
export const MyPersonInput = z.strictObject({ ...personFields, acknowledgedFindings, basedOn })
export type MyPersonInput = z.input<typeof MyPersonInput>

/** R19. Word for word what an agent gets when it looks this person up, and who has looked. */
export const MyRecord = z.strictObject({
  person: Person,
  seenByAgents: z.array(
    z.strictObject({ field: z.string(), value: z.string(), usedFor: z.string() }),
  ),
  neverSeen: z.array(z.string()),
  lookups: z.array(
    z.strictObject({
      at: IsoDateTime,
      agentName: z.string(),
      taskTitle: z.string().nullable(),
      reason: z.string(),
    }),
  ),
})
export type MyRecord = z.infer<typeof MyRecord>

// --- Members and invitations -----------------------------------------------------------------

export const Member = z.strictObject({
  userId: Id,
  name: z.string(),
  email: z.email(),
  role: Role,
  personId: Id.nullable(),
  /** Only for managers: the departments they run. */
  managedDepartmentIds: z.array(Id),
  joinedAt: IsoDateTime,
})
export type Member = z.infer<typeof Member>

export const MemberInput = z.strictObject({
  role: Role,
  managedDepartmentIds: z.array(Id).max(50),
  personId: Id.nullable(),
})
export type MemberInput = z.infer<typeof MemberInput>

export const Invitation = z.strictObject({
  id: Id,
  email: z.email(),
  role: Role,
  managedDepartmentIds: z.array(Id),
  personId: Id.nullable(),
  status: z.enum(['pending', 'accepted', 'cancelled', 'expired']),
  invitedBy: z.string(),
  expiresAt: IsoDateTime,
})
export type Invitation = z.infer<typeof Invitation>

export const InvitationInput = z.strictObject({
  email: z.email(),
  role: Role.exclude(['owner']),
  managedDepartmentIds: z.array(Id).max(50),
  personId: Id.nullable(),
})
export type InvitationInput = z.infer<typeof InvitationInput>

/** What the invited person sees before having an account in the company. */
export const InvitationPreview = z.strictObject({
  organizationName: z.string(),
  email: z.email(),
  role: Role,
  status: Invitation.shape.status,
})
export type InvitationPreview = z.infer<typeof InvitationPreview>

const departmentParams = z.strictObject({ departmentId: Id })
const responsibilityParams = z.strictObject({ responsibilityId: Id })
const personParams = z.strictObject({ personId: Id })
const memberParams = z.strictObject({ userId: Id })
const invitationParams = z.strictObject({ invitationId: Id })

export const peopleEndpoints = {
  listDepartments: endpoint({
    method: 'get',
    path: '/api/departments',
    summary: 'Departamentos de la empresa',
    response: z.strictObject({ departments: z.array(Department) }),
  }),
  createDepartment: endpoint({
    method: 'post',
    path: '/api/departments',
    summary: 'Crea un departamento',
    body: DepartmentInput,
    response: Department,
  }),
  updateDepartment: endpoint({
    method: 'put',
    path: '/api/departments/{departmentId}',
    summary: 'Cambia un departamento',
    params: departmentParams,
    body: DepartmentInput,
    response: Department,
  }),
  deleteDepartment: endpoint({
    method: 'delete',
    path: '/api/departments/{departmentId}',
    summary: 'Borra un departamento vacío; si tiene gente o agentes, responde conflict',
    params: departmentParams,
    response: Done,
  }),
  listResponsibilities: endpoint({
    method: 'get',
    path: '/api/responsibilities',
    summary: 'Responsabilidades declaradas y quién las lleva',
    response: z.strictObject({ responsibilities: z.array(Responsibility) }),
  }),
  createResponsibility: endpoint({
    method: 'post',
    path: '/api/responsibilities',
    summary: 'Crea una responsabilidad',
    body: ResponsibilityInput,
    response: Responsibility,
  }),
  updateResponsibility: endpoint({
    method: 'put',
    path: '/api/responsibilities/{responsibilityId}',
    summary: 'Cambia una responsabilidad',
    params: responsibilityParams,
    body: ResponsibilityInput,
    response: Responsibility,
  }),
  deleteResponsibility: endpoint({
    method: 'delete',
    path: '/api/responsibilities/{responsibilityId}',
    summary: 'Borra una responsabilidad y la quita de las fichas',
    params: responsibilityParams,
    response: Done,
  }),
  listPeople: endpoint({
    method: 'get',
    path: '/api/people',
    summary: 'Fichas de la empresa',
    response: z.strictObject({ people: z.array(Person) }),
  }),
  getPerson: endpoint({
    method: 'get',
    path: '/api/people/{personId}',
    summary: 'Una ficha',
    params: personParams,
    response: Person,
  }),
  createPerson: endpoint({
    method: 'post',
    path: '/api/people',
    summary: 'Crea una ficha, con cuenta o sin ella',
    body: PersonInput,
    response: Person,
  }),
  updatePerson: endpoint({
    method: 'put',
    path: '/api/people/{personId}',
    summary: 'Cambia una ficha. Si alguien la ha cambiado entretanto, responde conflict',
    params: personParams,
    body: PersonChange,
    response: Person,
  }),
  deletePerson: endpoint({
    method: 'delete',
    path: '/api/people/{personId}',
    summary: 'Borra una ficha. La cuenta, si la hay, sigue existiendo',
    params: personParams,
    response: Done,
  }),
  getMyRecord: endpoint({
    method: 'get',
    path: '/api/me/record',
    summary: 'Mi ficha: qué saben de mí los agentes y quién la ha consultado',
    response: MyRecord,
  }),
  updateMyRecord: endpoint({
    method: 'put',
    path: '/api/me/record',
    summary: 'Corrijo mi ficha',
    body: MyPersonInput,
    response: MyRecord,
  }),
  listMembers: endpoint({
    method: 'get',
    path: '/api/members',
    summary: 'Cuentas con acceso a la empresa',
    response: z.strictObject({ members: z.array(Member) }),
  }),
  updateMember: endpoint({
    method: 'put',
    path: '/api/members/{userId}',
    summary: 'Cambia el papel de una cuenta, sus departamentos o su ficha',
    params: memberParams,
    body: MemberInput,
    response: Member,
  }),
  removeMember: endpoint({
    method: 'delete',
    path: '/api/members/{userId}',
    summary: 'Quita el acceso a una cuenta. No se puede quitar al último propietario',
    params: memberParams,
    response: Done,
  }),
  listInvitations: endpoint({
    method: 'get',
    path: '/api/invitations',
    summary: 'Invitaciones enviadas',
    response: z.strictObject({ invitations: z.array(Invitation) }),
  }),
  createInvitation: endpoint({
    method: 'post',
    path: '/api/invitations',
    summary: 'Invita a una persona por correo',
    body: InvitationInput,
    response: Invitation,
  }),
  cancelInvitation: endpoint({
    method: 'delete',
    path: '/api/invitations/{invitationId}',
    summary: 'Anula una invitación pendiente',
    params: invitationParams,
    response: Done,
  }),
  previewInvitation: endpoint({
    access: 'anyone',
    method: 'get',
    path: '/api/invitations/{invitationId}/preview',
    summary: 'Lo que ve quien recibe la invitación, sin haber entrado',
    params: invitationParams,
    response: InvitationPreview,
  }),
  acceptInvitation: endpoint({
    access: 'account',
    method: 'post',
    path: '/api/invitations/{invitationId}/accept',
    summary: 'Acepta la invitación con la cuenta que ha entrado, que debe tener el mismo correo',
    params: invitationParams,
    response: Done,
  }),
}
