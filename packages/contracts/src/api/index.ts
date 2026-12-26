import { agentEndpoints } from './agents.ts'
import { auditEndpoints } from './audit.ts'
import { commsEndpoints } from './comms.ts'
import { decisionEndpoints } from './decisions.ts'
import { inventoryEndpoints } from './inventory.ts'
import { knowledgeEndpoints } from './knowledge.ts'
import { officeEndpoints } from './office.ts'
import { peopleEndpoints } from './people.ts'
import { sessionEndpoints } from './session.ts'
import { workEndpoints } from './work.ts'

export * from './agents.ts'
export * from './audit.ts'
export * from './comms.ts'
export * from './decisions.ts'
export * from './endpoint.ts'
export * from './inventory.ts'
export * from './knowledge.ts'
export * from './office.ts'
export * from './people.ts'
export * from './session.ts'
export * from './work.ts'

export const endpoints = {
  ...sessionEndpoints,
  ...officeEndpoints,
  ...peopleEndpoints,
  ...auditEndpoints,
  ...agentEndpoints,
  ...workEndpoints,
  ...decisionEndpoints,
  ...commsEndpoints,
  ...knowledgeEndpoints,
  ...inventoryEndpoints,
}
export type Endpoints = typeof endpoints
export type EndpointName = keyof Endpoints
