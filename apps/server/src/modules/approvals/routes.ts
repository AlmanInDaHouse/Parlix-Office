import { decisionEndpoints } from '@office/contracts/api'
import type { Api } from '../../http/api.ts'
import { decideApproval } from './decide.ts'
import { listApprovals } from './list.ts'
import type { OutsideTools } from './outside.ts'
import { readApproval } from './read.ts'
import { reviseApproval } from './revise.ts'
import type { TasksOfActions } from './tasks.ts'
import { readWaiting, type Waiting } from './waiting.ts'

/** Who can do each thing depends on the action, so it is looked at with it in front. The handoffs are spec 303. */
export function approvalRoutes(
  api: Api,
  dependencies: {
    tasks: TasksOfActions
    /** How each tool that reaches outside the company is done. Here it only says what code adds. */
    outside: OutsideTools
    /** What waits for somebody in the other modules. */
    others: readonly Waiting[]
  },
) {
  const { tasks } = dependencies

  api.route(decisionEndpoints.listWaiting, {}, (_input, context) =>
    readWaiting(context, dependencies),
  )

  api.route(decisionEndpoints.listApprovals, {}, ({ query }, context) =>
    listApprovals(context, query, tasks),
  )

  api.route(decisionEndpoints.getApproval, {}, ({ params }, context) =>
    readApproval(context, params.approvalId, tasks),
  )

  api.route(decisionEndpoints.decideApproval, {}, ({ params, body }, context) =>
    decideApproval(context, params.approvalId, body, tasks),
  )

  api.route(decisionEndpoints.reviseApproval, {}, ({ params, body }, context) =>
    reviseApproval(context, params.approvalId, body, dependencies),
  )
}
