import { officeEndpoints } from '@office/contracts/api'
import { readEventPage } from '../../events/index.ts'
import type { Api } from '../../http/api.ts'
import {
  listPlanVersions,
  readCurrentPlan,
  readPlanVersion,
  restorePlanVersion,
  savePlan,
} from './plan.ts'
import { readSnapshot } from './snapshot.ts'

export function officeRoutes(api: Api) {
  api.route(officeEndpoints.getPlan, {}, async (_input, context) => ({
    current: await context.run(readCurrentPlan, { readOnly: true }),
  }))

  api.route(officeEndpoints.savePlan, { permission: 'office.edit' }, ({ body }, context) =>
    context.run((tx) => savePlan(tx, body, context.actor)),
  )

  api.route(officeEndpoints.listPlanVersions, {}, async (_input, context) => ({
    versions: await context.run(listPlanVersions, { readOnly: true }),
  }))

  api.route(officeEndpoints.getPlanVersion, {}, ({ params }, context) =>
    context.run((tx) => readPlanVersion(tx, params.version), { readOnly: true }),
  )

  api.route(
    officeEndpoints.restorePlanVersion,
    { permission: 'office.edit' },
    ({ params }, context) =>
      context.run((tx) => restorePlanVersion(tx, params.version, context.actor)),
  )

  api.route(officeEndpoints.getSnapshot, {}, (_input, context) =>
    context.run(readSnapshot, { isolationLevel: 'repeatable read', readOnly: true }),
  )

  api.route(officeEndpoints.listEvents, {}, ({ query }, context) =>
    context.run((tx) => readEventPage(tx, query), {
      isolationLevel: 'repeatable read',
      readOnly: true,
    }),
  )
}
