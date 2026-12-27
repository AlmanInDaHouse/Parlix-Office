import { accountEndpoints } from './accounts.ts'
import { agentEndpoints } from './agents.ts'
import { auditEndpoints } from './audit.ts'
import { commsEndpoints } from './comms.ts'
import { decisionEndpoints } from './decisions.ts'
import { inventoryEndpoints } from './inventory.ts'
import { DOCUMENT_ORIGINAL_PATH, knowledgeEndpoints } from './knowledge.ts'
import { EVENT_STREAM_PATH, officeEndpoints } from './office.ts'
import { peopleEndpoints } from './people.ts'
import { sessionEndpoints } from './session.ts'
import { CHAT_STREAM_PATH, workEndpoints } from './work.ts'

export * from './accounts.ts'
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
  ...accountEndpoints,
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

/**
 * The ones that do not answer with JSON, so they have no entry above: two channels and a file. They
 * all belong to a company, and say which with `inOrganization`. Whoever goes over the whole API, like
 * the tests that attack it from another company, has to go over these too.
 */
export const streamRoutes = [
  { method: 'get', path: EVENT_STREAM_PATH },
  { method: 'post', path: CHAT_STREAM_PATH },
  { method: 'get', path: DOCUMENT_ORIGINAL_PATH },
] as const
