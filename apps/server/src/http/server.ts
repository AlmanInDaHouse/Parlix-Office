import type { Session } from '@office/contracts/api'
import { type Auth, accountRoutes } from '../accounts/index.ts'
import type { Accounts } from '../db/accounts.ts'
import type { Database } from '../db/index.ts'
import type { EventHub } from '../events/index.ts'
import { agentRoutes } from '../modules/agents/index.ts'
import { knowledgeRoutes } from '../modules/knowledge/index.ts'
import { officeRoutes, removeFromPlan } from '../modules/office/index.ts'
import { listMembers, orgRoutes, sessionReader } from '../modules/org/index.ts'
import type { StoragePort } from '../ports/storage.ts'
import { Api } from './api.ts'
import { eventStream } from './event-stream.ts'

interface HttpDependencies {
  database: Database
  accounts: Accounts
  hub: EventHub
  auth: Auth
  storage: StoragePort
  webOrigin: string
  models: Session['models']
}

export function createHttpApp(dependencies: HttpDependencies) {
  const { hub, auth } = dependencies
  const api = new Api({
    ...dependencies,
    identify: auth.identify,
    readSession: sessionReader(dependencies),
  })

  accountRoutes(api, dependencies)
  orgRoutes(api, dependencies)
  eventStream(api, hub)
  officeRoutes(api)
  agentRoutes(api, {
    accountNames: async (context) =>
      (await listMembers(dependencies.accounts, context)).map(({ name }) => name),
    leavePlan: (tx, { id, name }, actor) =>
      removeFromPlan(tx, { type: 'agent', id, label: name }, actor),
  })
  knowledgeRoutes(api, dependencies)

  api.app.doc31('/api/openapi.json', {
    openapi: '3.1.0',
    info: { title: 'Parlix Office', version: '0.0.0' },
  })
  return api.app
}
