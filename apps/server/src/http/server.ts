import { JsonValue } from '@office/contracts'
import type { Session } from '@office/contracts/api'
import * as z from 'zod'
import { type Auth, accountRoutes } from '../accounts/index.ts'
import type { Accounts } from '../db/accounts.ts'
import type { Database } from '../db/index.ts'
import type { EventHub } from '../events/index.ts'
import { agentRoutes, listAgentsLive } from '../modules/agents/index.ts'
import { actionsOfMail, approvalRoutes, type OutsideTools } from '../modules/approvals/index.ts'
import { auditRoutes } from '../modules/audit/index.ts'
import { commsRoutes, waitingInOutbox } from '../modules/comms/index.ts'
import { knowledgeRoutes } from '../modules/knowledge/index.ts'
import {
  listSeats,
  officeRoutes,
  openEvents,
  releaseRooms,
  removeFromPlan,
} from '../modules/office/index.ts'
import { listDepartmentCards, listMembers, orgRoutes, sessionReader } from '../modules/org/index.ts'
import { peopleRoutes } from '../modules/people/index.ts'
import {
  forgetPerson,
  readableTitles,
  resumeWork,
  tasksOfActions,
  tasksOfMails,
  waitingInTasks,
  workOfAgent,
  workRoutes,
} from '../modules/work/index.ts'
import type { StoragePort } from '../ports/storage.ts'
import { Api } from './api.ts'
import { eventStream } from './event-stream.ts'

// It has itself inside, so whoever describes the API would never end if it could not call it by its name.
z.globalRegistry.add(JsonValue, { id: 'JsonValue' })

interface HttpDependencies {
  database: Database
  accounts: Accounts
  hub: EventHub
  auth: Auth
  storage: StoragePort
  /** How each tool that reaches outside the company is done. */
  outside: OutsideTools
  webOrigin: string
  models: Session['models']
  /** Whether anybody at this computer gets in as Marta without a password. Only for development. */
  devEntry: boolean
}

/** The whole API. Whoever starts it can only listen with it: a route is added here, where the tests look. */
export async function createHttpApp(
  dependencies: HttpDependencies,
): Promise<Pick<Api['app'], 'fetch' | 'routes'>> {
  const { hub, auth, devEntry } = dependencies
  const api = new Api({
    ...dependencies,
    identify: auth.identify,
    readSession: sessionReader(dependencies),
  })

  accountRoutes(api, dependencies)
  orgRoutes(api, { ...dependencies, agents: listAgentsLive, releaseRooms })
  peopleRoutes(api, {
    departments: listDepartmentCards,
    accounts: (context) => listMembers(dependencies.accounts, context),
    seats: listSeats,
    taskTitles: readableTitles,
    leavePlan: (tx, person, actor) => removeFromPlan(tx, { type: 'person', ...person }, actor),
    forgetPerson,
  })
  eventStream(api, hub, openEvents(readableTitles))
  officeRoutes(api, readableTitles)
  agentRoutes(api, {
    accountNames: async (context) =>
      (await listMembers(dependencies.accounts, context)).map(({ name }) => name),
    leavePlan: (tx, { id, name }, actor) =>
      removeFromPlan(tx, { type: 'agent', id, label: name }, actor),
    workOfAgent,
    resumeWork,
  })
  knowledgeRoutes(api, dependencies)
  workRoutes(api)
  const mails = { actions: actionsOfMail, tasks: tasksOfMails }
  commsRoutes(api, mails)
  approvalRoutes(api, {
    tasks: tasksOfActions,
    outside: dependencies.outside,
    others: [waitingInTasks, waitingInOutbox(mails)],
  })
  auditRoutes(api)

  api.app.doc31('/api/openapi.json', {
    openapi: '3.1.0',
    info: { title: 'Parlix Office', version: '0.0.0' },
  })
  if (devEntry) {
    // Only when it is asked for: it brings the example company with it.
    const { openDevEntry } = await import('../seed/dev-entry.ts')
    openDevEntry(api.app, dependencies)
  }
  const { fetch, routes } = api.app
  return { fetch, routes }
}
