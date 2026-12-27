import type { OfficeEventType } from '@office/contracts'
import type { EndpointName } from '@office/contracts/api'

export type Topic =
  /** All of it: from now on it is somebody else, or another company. The page starts again. */
  | 'company'
  /** The snapshot that the scene and the list draw. It lives in the store, not among the queries. */
  | 'office'
  | 'session'
  | 'plan'
  | 'departments'
  | 'responsibilities'
  | 'people'
  | 'members'
  | 'invitations'
  | 'audit'
  | 'agents'
  | 'policy'
  | 'halts'
  | 'usage'
  | 'tasks'
  | 'chat'
  | 'waiting'
  | 'approvals'
  | 'handoffs'
  | 'mailbox'
  | 'mail'
  | 'outgoing'
  | 'documents'
  | 'devices'

/**
 * Of what is read, what its answer is made of. Of what is written, what it changes. That way no
 * button has to remember which lists it leaves out of date. An empty list is an answer that never
 * changes.
 */
export const TOPICS: Record<EndpointName, readonly Topic[]> = {
  requestAccountLink: [],
  openAccountLink: [],
  choosePassword: ['company'],
  signIn: ['company'],
  signOut: ['company'],
  getSession: ['session', 'members', 'people'],
  createOrganization: ['company'],
  switchOrganization: ['company'],

  getPlan: ['plan'],
  listPlanVersions: ['plan'],
  getPlanVersion: [],
  savePlan: ['plan'],
  restorePlanVersion: ['plan'],
  getSnapshot: ['office'],
  getReplayStart: [],
  listEvents: [],

  listDepartments: ['departments', 'people', 'agents', 'members'],
  createDepartment: ['departments', 'office'],
  updateDepartment: ['departments', 'office'],
  deleteDepartment: ['departments', 'office'],
  listResponsibilities: ['responsibilities', 'people'],
  createResponsibility: ['responsibilities'],
  updateResponsibility: ['responsibilities'],
  deleteResponsibility: ['responsibilities'],

  listPeople: ['people', 'responsibilities', 'members', 'plan'],
  getPerson: ['people', 'responsibilities', 'members', 'plan'],
  createPerson: ['people', 'office'],
  updatePerson: ['people', 'office'],
  deletePerson: ['people', 'office', 'plan', 'handoffs', 'waiting'],
  getMyRecord: ['people', 'responsibilities', 'members', 'plan'],
  updateMyRecord: ['people', 'office'],

  listMembers: ['members', 'people'],
  updateMember: ['members'],
  removeMember: ['members'],
  listInvitations: ['invitations'],
  createInvitation: ['invitations'],
  cancelInvitation: ['invitations'],
  previewInvitation: ['invitations'],
  acceptInvitation: ['company'],

  listAudit: ['audit'],

  listTools: [],
  listAgents: ['agents', 'policy', 'usage'],
  getAgent: ['agents', 'policy', 'usage'],
  createAgent: ['agents', 'office'],
  updateAgent: ['agents', 'office'],
  updateOrchestrator: ['agents', 'office'],
  deleteAgent: ['agents', 'office', 'plan'],
  listHalts: ['halts', 'agents'],
  haltAgents: ['halts'],
  getPolicy: ['policy', 'departments'],
  updateOrganizationPolicy: ['policy'],
  updateDepartmentPolicy: ['policy'],
  getUsage: ['usage', 'policy'],
  getTransparencySheet: ['agents', 'policy', 'departments'],

  listTasks: ['tasks'],
  getTask: ['tasks'],
  createTask: ['tasks'],
  cancelTask: ['tasks', 'waiting', 'approvals', 'handoffs', 'outgoing'],
  resumeTask: ['tasks', 'waiting'],
  // Choosing a person can add the responsibility to their record.
  answerQuestion: ['tasks', 'waiting', 'people'],
  getStepContext: [],
  getChat: ['chat'],
  clearChat: ['chat'],

  listWaiting: ['waiting'],
  listApprovals: ['approvals'],
  getApproval: ['approvals'],
  decideApproval: ['approvals', 'waiting', 'tasks', 'mail', 'outgoing'],
  reviseApproval: ['approvals', 'waiting', 'tasks'],
  listHandoffs: ['handoffs'],
  getHandoff: ['handoffs'],
  // Accepting one withdraws the mails that nobody had approved yet.
  resolveHandoff: ['handoffs', 'waiting', 'tasks', 'approvals'],

  getMailbox: ['mailbox', 'agents'],
  setMailbox: ['mailbox'],
  listMailThreads: ['mail'],
  getMailThread: ['mail'],
  listOutgoing: ['outgoing'],
  resolveOutgoing: ['outgoing', 'mail', 'waiting', 'tasks'],

  listDocuments: ['documents'],
  getDocument: ['documents'],
  uploadDocument: ['documents'],
  updateDocument: ['documents'],
  deleteDocument: ['documents'],

  listDevices: ['devices', 'people', 'departments', 'plan'],
  getDevice: ['devices', 'people', 'departments', 'plan'],
  createDevice: ['devices', 'office'],
  updateDevice: ['devices', 'office'],
  deleteDevice: ['devices', 'office', 'plan'],
  writeInventory: ['devices'],
  importDevices: ['devices', 'office'],
  importBom: ['devices'],
  getBom: ['devices'],
  deleteBom: ['devices'],
}

/** What each event changes. How the agents are is not here: the store applies the event itself. */
export const EVENT_TOPICS: Record<OfficeEventType, readonly Topic[]> = {
  'agent.state': ['halts'],
  'task.created': ['tasks'],
  'task.step': ['tasks', 'waiting', 'documents', 'usage'],
  'handoff.requested': ['handoffs', 'tasks', 'waiting'],
  'handoff.resolved': ['handoffs', 'tasks', 'waiting'],
  'approval.requested': ['approvals', 'tasks', 'waiting'],
  'approval.resolved': ['approvals', 'tasks', 'waiting', 'outgoing'],
  'mail.received': ['mail'],
  'mail.sent': ['mail', 'outgoing', 'waiting'],
  'budget.stopped': ['tasks', 'waiting', 'usage'],
}
