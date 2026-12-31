import { TOOLS, ToolName } from '@office/contracts'
import { agentEndpoints } from '@office/contracts/api'
import { type Api, DONE } from '../../http/api.ts'
import { ApiFailure } from '../../http/failure.ts'
import { canSee, readAgent, readAgents } from './agents.ts'
import { haltAgents, listHalts } from './halts.ts'
import {
  type AgentDependencies,
  createAgent,
  deleteAgent,
  updateAgent,
  updateOrchestrator,
} from './manage.ts'
import { readPolicy, updatePolicy } from './policy.ts'
import { readUsage } from './usage.ts'

const READ = { readOnly: true }

export function agentRoutes(api: Api, dependencies: AgentDependencies) {
  // It is the list of all that an agent could ever do, and says nothing of what this company has.
  api.route(agentEndpoints.listTools, {}, async () => ({ tools: TOOL_LIST }))

  // Whoever can look into none of them gets an empty list: they still see them move in the office.
  api.route(agentEndpoints.listAgents, {}, (_input, context) =>
    context.run(async (tx) => {
      const agents = await readAgents(tx)
      return { agents: agents.filter((agent) => canSee(context, agent)) }
    }, READ),
  )

  api.route(agentEndpoints.getAgent, {}, ({ params }, context) =>
    context.run(async (tx) => {
      const agent = await readAgent(tx, params.agentId)
      if (canSee(context, agent)) return agent
      throw new ApiFailure('forbidden', 'Este agente es de un departamento que no puedes ver.')
    }, READ),
  )

  api.route(agentEndpoints.createAgent, {}, ({ body }, context) =>
    createAgent(context, body, dependencies),
  )

  api.route(agentEndpoints.updateAgent, {}, ({ params, body }, context) =>
    updateAgent(context, params.agentId, body, dependencies),
  )

  api.route(agentEndpoints.updateOrchestrator, {}, ({ body }, context) =>
    updateOrchestrator(context, body, dependencies),
  )

  api.route(agentEndpoints.deleteAgent, {}, async ({ params }, context) => {
    await deleteAgent(context, params.agentId, dependencies)
    return DONE
  })

  api.route(agentEndpoints.listHalts, {}, (_input, context) =>
    context.run(async (tx) => ({ halts: await listHalts(tx, context) }), READ),
  )

  api.route(agentEndpoints.haltAgents, {}, async ({ body }, context) => ({
    halts: await haltAgents(context, body, dependencies),
  }))

  api.route(agentEndpoints.getPolicy, {}, (_input, context) =>
    context.run((tx) => readPolicy(tx, context), READ),
  )

  api.route(agentEndpoints.updateOrganizationPolicy, {}, ({ body }, context) =>
    updatePolicy(context, null, body),
  )

  api.route(agentEndpoints.updateDepartmentPolicy, {}, ({ params, body }, context) =>
    updatePolicy(context, params.departmentId, body),
  )

  api.route(agentEndpoints.getUsage, {}, ({ query }, context) =>
    context.run((tx) => readUsage(tx, context, query), READ),
  )
}

const TOOL_LIST = ToolName.options.map((name) => {
  const { label, description, effect, readsOutside, readsSensitive } = TOOLS[name]
  return { name, label, description, effect, readsOutside, readsSensitive }
})
