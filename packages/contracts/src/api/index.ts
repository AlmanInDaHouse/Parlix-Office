import { auditEndpoints } from './audit.ts'
import { officeEndpoints } from './office.ts'
import { peopleEndpoints } from './people.ts'
import { sessionEndpoints } from './session.ts'

export * from './audit.ts'
export * from './endpoint.ts'
export * from './office.ts'
export * from './people.ts'
export * from './session.ts'

export const endpoints = {
  ...sessionEndpoints,
  ...officeEndpoints,
  ...peopleEndpoints,
  ...auditEndpoints,
}
export type Endpoints = typeof endpoints
export type EndpointName = keyof Endpoints
