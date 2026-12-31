import { auditEndpoints } from '@office/contracts/api'
import { type Api, reachOf, requirePermission } from '../../http/api.ts'
import { readAudit } from './read.ts'

export function auditRoutes(api: Api) {
  api.route(auditEndpoints.listAudit, {}, ({ query }, context) => {
    const reach = reachOf(context, 'audit.read')
    if (query.departmentId) requirePermission(context, 'audit.read', query.departmentId)
    return context.run((tx) => readAudit(tx, query, reach), { readOnly: true })
  })
}
