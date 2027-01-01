import { officeEndpoints } from '@office/contracts/api'
import { readEventPage } from '../../events/index.ts'
import { type Api, reachOf } from '../../http/api.ts'
import { MB, upTo } from '../../http/body.ts'
import type { OrgContext } from '../../http/context.ts'
import { openEvents } from './open-events.ts'
import {
  listPlanVersions,
  type PlanEditor,
  readCurrentPlan,
  readPlanVersion,
  restorePlanVersion,
  savePlan,
} from './plan.ts'
import type { ReadableTasks } from './sight.ts'
import { readSnapshot } from './snapshot.ts'

/** Whoever cannot change anything does not even get to wait. */
function editorOf(context: OrgContext): PlanEditor {
  reachOf(context, 'office.edit')
  return {
    actor: context.actor,
    within: async (tx) => reachOf(await context.again(tx), 'office.edit'),
  }
}

export function officeRoutes(api: Api, readableTasks: ReadableTasks) {
  api.route(officeEndpoints.getPlan, {}, async (_input, context) => ({
    current: await context.run(readCurrentPlan, { readOnly: true }),
  }))

  // A plan has up to 5000 objects on each floor, and each takes about 200 bytes.
  api.route(officeEndpoints.savePlan, { limit: upTo(4 * MB) }, async ({ body }, context) => {
    const editor = editorOf(context)
    return context.run((tx) => savePlan(tx, body, editor))
  })

  api.route(officeEndpoints.listPlanVersions, {}, async (_input, context) => ({
    versions: await context.run(listPlanVersions, { readOnly: true }),
  }))

  api.route(officeEndpoints.getPlanVersion, {}, ({ params }, context) =>
    context.run((tx) => readPlanVersion(tx, params.version), { readOnly: true }),
  )

  api.route(officeEndpoints.restorePlanVersion, {}, async ({ params }, context) => {
    const editor = editorOf(context)
    return context.run((tx) => restorePlanVersion(tx, params.version, editor))
  })

  api.route(officeEndpoints.getSnapshot, {}, (_input, context) =>
    context.run((tx) => readSnapshot(tx, context.session, readableTasks), {
      isolationLevel: 'repeatable read',
      readOnly: true,
    }),
  )

  api.route(officeEndpoints.listEvents, {}, ({ query }, context) => {
    const forWhom = { who: context.session, openEvents: openEvents(readableTasks) }
    return context.run((tx) => readEventPage(tx, query, forWhom), {
      isolationLevel: 'repeatable read',
      readOnly: true,
    })
  })
}
