import * as z from 'zod'
import { ActionEffect } from '../action.ts'
import { Autonomy } from '../autonomy.ts'
import { HexColor, Id, IsoDateTime, Usd } from '../common.ts'
import { EventActor } from '../office-event.ts'
import { ToolName } from '../tools.ts'
import { Done, endpoint } from './endpoint.ts'

const Name = z.string().trim().min(1).max(120)
/** One of the things an agent can be allowed to do. They come from `TOOLS`. */
export const ToolInfo = z.strictObject({
  name: ToolName,
  /** For people: «Leer correos de clientes». */
  label: z.string(),
  description: z.string(),
  effect: ActionEffect,
  /** It may bring in text written outside the company. First leg of the rule of two. */
  readsOutside: z.boolean(),
  /** It may bring in data that should not leave the company. Second leg. */
  readsSensitive: z.boolean(),
})
export type ToolInfo = z.infer<typeof ToolInfo>

const Instructions = z.string().max(20_000)
const Limit = Usd.max(1000).nullable()

export const AgentInput = z.strictObject({
  /** After what it does, never like a person. The server refuses the name of somebody who works here. */
  name: Name,
  departmentId: Id,
  color: HexColor,
  instructions: Instructions,
  tools: z.array(ToolName).max(40),
  /** Null: what its department says. */
  autonomy: Autonomy.nullable(),
  perTaskUsd: Limit,
  perDayUsd: Limit,
})
export type AgentInput = z.infer<typeof AgentInput>

/** The orchestrator has no department, and its tools are not chosen. */
export const OrchestratorInput = AgentInput.omit({ departmentId: true, tools: true })
export type OrchestratorInput = z.infer<typeof OrchestratorInput>

/**
 * The `updatedAt` of the agent as whoever changes it had it in front. If somebody has changed it since,
 * `conflict`: instructions are long, and one left open would take away what the other has written.
 * Saving again what is already there is not a change.
 */
const basedOn = IsoDateTime
export const AgentChange = z.strictObject({ ...AgentInput.shape, basedOn })
export type AgentChange = z.infer<typeof AgentChange>
export const OrchestratorChange = z.strictObject({ ...OrchestratorInput.shape, basedOn })
export type OrchestratorChange = z.infer<typeof OrchestratorChange>

export const Agent = z.strictObject({
  ...AgentInput.shape,
  id: Id,
  departmentId: Id.nullable(),
  orchestrator: z.boolean(),
  /** What really applies once the company and the department have had their say. */
  effective: z.strictObject({
    autonomy: Autonomy,
    perTaskUsd: Usd,
    perDayUsd: Usd,
    /** The ones it has minus the ones forbidden above. */
    tools: z.array(ToolName),
  }),
  spentTodayUsd: Usd,
  updatedAt: IsoDateTime,
})
export type Agent = z.infer<typeof Agent>

/**
 * Limits of a level. They go down and can only be cut: a department cannot give what the company
 * does not, nor an agent what its department does not.
 */
export const PolicyLevel = z.strictObject({
  autonomy: Autonomy.nullable(),
  ceiling: Autonomy.nullable(),
  perTaskUsd: Limit,
  perDayUsd: Limit,
  forbiddenTools: z.array(ToolName).max(40),
})
export type PolicyLevel = z.infer<typeof PolicyLevel>

/** The company always says how much: 0.25 $ per task and 2 $ per day unless someone changes it. */
export const OrganizationPolicy = z.strictObject({
  ...PolicyLevel.shape,
  autonomy: Autonomy,
  ceiling: Autonomy,
  perTaskUsd: Usd.max(1000),
  perDayUsd: Usd.max(1000),
})
export type OrganizationPolicy = z.infer<typeof OrganizationPolicy>

export const Policy = z.strictObject({
  organization: OrganizationPolicy,
  departments: z.array(z.strictObject({ ...PolicyLevel.shape, departmentId: Id })),
})
export type Policy = z.infer<typeof Policy>

export const HaltScope = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('organization') }),
  z.strictObject({ type: z.literal('department'), id: Id }),
  z.strictObject({ type: z.literal('agent'), id: Id }),
])
export type HaltScope = z.infer<typeof HaltScope>

/**
 * R26. Stopping keeps the work where it is; starting again continues from there. It adds or lifts only
 * what whoever asks has a say in. Whoever has none in what is still on gets `forbidden`, and who put it.
 */
export const HaltRequest = z.strictObject({
  scope: HaltScope,
  halted: z.boolean(),
  reason: z.string().trim().max(280).nullable(),
})
export type HaltRequest = z.infer<typeof HaltRequest>

/**
 * A stop that is on. Each scope has its own, so lifting the one of the company does not wake up an
 * agent that somebody stopped on purpose. And in each scope, so has each level: what the owner stops, no
 * manager starts again, not even by lifting their own.
 */
export const Halt = z.strictObject({
  scope: HaltScope,
  /**
   * `organization`: put by somebody who may stop the whole company, and only they can lift it.
   * `department`: put by whoever runs that department. They can lift it, and so can the others.
   */
  level: z.enum(['organization', 'department']),
  by: EventActor,
  reason: z.string().nullable(),
  at: IsoDateTime,
  /** The agents it reaches today. */
  agentIds: z.array(Id),
})
export type Halt = z.infer<typeof Halt>

const usage = { usd: Usd, calls: z.int().min(0) }

/** What the agents cost. By agent, department and model; never by person (section 12). */
export const Usage = z.strictObject({
  from: IsoDateTime,
  to: IsoDateTime,
  totalUsd: Usd,
  today: z.strictObject({ spentUsd: Usd, limitUsd: Usd }),
  byDay: z.array(z.strictObject({ day: z.iso.date(), usd: Usd })),
  byDepartment: z.array(z.strictObject({ departmentId: Id.nullable(), ...usage })),
  byAgent: z.array(z.strictObject({ agentId: Id, ...usage })),
  byModel: z.array(
    z.strictObject({
      model: z.string(),
      inputTokens: z.int().min(0),
      outputTokens: z.int().min(0),
      ...usage,
    }),
  ),
})
export type Usage = z.infer<typeof Usage>

/** Section 12: what a company can show to its people about the agents it uses. */
export const TransparencySheet = z.strictObject({
  organization: z.string(),
  generatedAt: IsoDateTime,
  agents: z.array(
    z.strictObject({
      name: z.string(),
      department: z.string().nullable(),
      purpose: z.string(),
      reads: z.array(z.string()),
      doesAlone: z.array(z.string()),
      asksFirst: z.array(z.string()),
    }),
  ),
  handoffRules: z.array(z.string()),
  neverDoes: z.array(z.string()),
  models: z.array(z.strictObject({ role: z.string(), model: z.string() })),
})
export type TransparencySheet = z.infer<typeof TransparencySheet>

const agentParams = z.strictObject({ agentId: Id })
const departmentParams = z.strictObject({ departmentId: Id })

export const agentEndpoints = {
  listTools: endpoint({
    method: 'get',
    path: '/api/tools',
    summary: 'Herramientas que puede tener un agente',
    response: z.strictObject({ tools: z.array(ToolInfo) }),
  }),
  listAgents: endpoint({
    method: 'get',
    path: '/api/agents',
    summary: 'Agentes de la empresa, con el orquestador',
    response: z.strictObject({ agents: z.array(Agent) }),
  }),
  getAgent: endpoint({
    method: 'get',
    path: '/api/agents/{agentId}',
    summary: 'Un agente y lo que de verdad se le aplica',
    params: agentParams,
    response: Agent,
  }),
  createAgent: endpoint({
    method: 'post',
    path: '/api/agents',
    summary: 'Crea un agente en un departamento',
    body: AgentInput,
    response: Agent,
  }),
  updateAgent: endpoint({
    method: 'put',
    path: '/api/agents/{agentId}',
    summary: 'Cambia un agente. Vale desde su siguiente paso',
    params: agentParams,
    body: AgentChange,
    response: Agent,
  }),
  updateOrchestrator: endpoint({
    method: 'put',
    path: '/api/orchestrator',
    summary: 'Cambia el orquestador',
    body: OrchestratorChange,
    response: Agent,
  }),
  deleteAgent: endpoint({
    method: 'delete',
    path: '/api/agents/{agentId}',
    summary: 'Borra un agente. Con trabajo a medias, o si es el orquestador, responde conflict',
    params: agentParams,
    response: Done,
  }),
  listHalts: endpoint({
    method: 'get',
    path: '/api/halts',
    summary: 'Qué está parado, quién lo paró y por qué',
    response: z.strictObject({ halts: z.array(Halt) }),
  }),
  haltAgents: endpoint({
    method: 'post',
    path: '/api/halts',
    summary: 'Para o reanuda un agente, un departamento o la empresa entera',
    body: HaltRequest,
    response: z.strictObject({ halts: z.array(Halt) }),
  }),
  getPolicy: endpoint({
    method: 'get',
    path: '/api/policy',
    summary: 'Autonomía, topes y herramientas prohibidas, por empresa y por departamento',
    response: Policy,
  }),
  updateOrganizationPolicy: endpoint({
    method: 'put',
    path: '/api/policy',
    summary: 'Cambia los límites de la empresa',
    body: OrganizationPolicy,
    response: Policy,
  }),
  updateDepartmentPolicy: endpoint({
    method: 'put',
    path: '/api/policy/departments/{departmentId}',
    summary: 'Cambia los límites de un departamento, sin pasar de los de la empresa',
    params: departmentParams,
    body: PolicyLevel,
    response: Policy,
  }),
  getUsage: endpoint({
    method: 'get',
    path: '/api/usage',
    summary: 'Qué han costado los agentes',
    query: z.strictObject({ from: IsoDateTime.optional(), to: IsoDateTime.optional() }),
    response: Usage,
  }),
  getTransparencySheet: endpoint({
    method: 'get',
    path: '/api/transparency',
    summary: 'Ficha de transparencia, para enseñar o exportar',
    response: TransparencySheet,
  }),
}
