import { sessionEndpoints } from '@office/contracts/api'
import type { Database } from '../db/index.ts'
import type { EventHub } from '../events/index.ts'
import { officeRoutes } from '../modules/office/index.ts'
import { Api } from './api.ts'
import type { SessionResolver } from './context.ts'
import { eventStream } from './event-stream.ts'
import { ApiFailure } from './failure.ts'

export interface HttpDependencies {
  database: Database
  hub: EventHub
  resolveSession: SessionResolver
}

export function createHttpApp({ database, hub, resolveSession }: HttpDependencies) {
  const api = new Api({ database, resolveSession })

  api.open(sessionEndpoints.getSession, async (_input, request) => {
    const session = await resolveSession(request)
    if (!session) throw new ApiFailure('unauthenticated', 'Tienes que iniciar sesión.')
    return session
  })
  eventStream(api, hub)
  officeRoutes(api)

  api.app.doc31('/api/openapi.json', {
    openapi: '3.1.0',
    info: { title: 'Parlix Office', version: '0.0.0' },
  })
  return api.app
}
