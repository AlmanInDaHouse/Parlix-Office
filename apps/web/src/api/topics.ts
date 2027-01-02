import type { OfficeEventType } from '@office/contracts'
import type { EndpointName } from '@office/contracts/api'

export type Topic =
  /** All of it: from now on it is somebody else, in every window. The page starts again. */
  | 'account'
  /** All of it too, but only in this window: it is another company. */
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
  | 'scans'
  | 'realViews'

/**
 * Of what is read, what its answer is made of. Of what is written, what it changes. That way no
 * button has to remember which lists it leaves out of date. An empty list is an answer that never
 * changes.
 */
export const TOPICS: Record<EndpointName, readonly Topic[]> = {
  requestAccountLink: [],
  openAccountLink: [],
  choosePassword: ['account'],
  signIn: ['account'],
  signOut: ['account'],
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
  deleteDepartment: ['departments', 'office', 'members', 'invitations'],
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
  createInvitation: ['invitations', 'outgoing'],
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
  // It grows while the step is being done. And what can be opened of it changes: a record that is deleted
  // takes with it what the agents had looked up there.
  getStepContext: ['tasks', 'people', 'documents'],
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

  listScans: ['scans'],
  getScan: ['scans'],
  createScan: ['scans'],
  retryScan: ['scans'],
  // It saves the plan, and what is laid on it can be seen from then on.
  acceptScan: ['scans', 'plan', 'realViews'],
  deleteScan: ['scans', 'realViews'],
  listRealViews: ['realViews', 'plan'],
  alignRealView: ['realViews'],
}

/** What each event changes. How the agents are is not here: the store applies the event itself. */
export const EVENT_TOPICS: Record<OfficeEventType, readonly Topic[]> = {
  // It is the only news of an agent that gets stuck, and then its task waits for somebody.
  'agent.state': ['halts', 'tasks', 'waiting', 'approvals'],
  'task.created': ['tasks', 'audit'],
  // A thread of mails says who has the next word, and that changes with the task behind it. What was approved has
  // no event of its own when it is done: its task goes on.
  'task.step': ['tasks', 'waiting', 'approvals', 'mail', 'documents', 'usage', 'audit'],
  'handoff.requested': ['handoffs', 'tasks', 'waiting', 'mail', 'audit'],
  'handoff.resolved': ['handoffs', 'tasks', 'waiting', 'mail', 'audit'],
  'approval.requested': ['approvals', 'tasks', 'waiting', 'mail', 'audit'],
  'approval.resolved': ['approvals', 'tasks', 'waiting', 'mail', 'outgoing', 'audit'],
  'mail.received': ['mail', 'audit'],
  'mail.sent': ['mail', 'outgoing', 'waiting', 'audit'],
  // It says no more than this: a mail on its way out waits for somebody, or not any more.
  'mail.changed': ['mail', 'outgoing', 'waiting', 'audit'],
  'budget.stopped': ['tasks', 'waiting', 'usage', 'audit'],
}
