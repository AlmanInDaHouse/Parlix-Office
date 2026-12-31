import { peopleEndpoints } from '@office/contracts/api'
import { type Api, DONE } from '../../http/api.ts'
import { createPerson, deletePerson, updatePerson } from './manage.ts'
import { type MyRecordDependencies, readMyRecord, updateMyRecord } from './my-record.ts'
import { type PeopleDependencies, readPeople, readPerson, viewerOf } from './records.ts'
import {
  createResponsibility,
  deleteResponsibility,
  listResponsibilities,
  updateResponsibility,
} from './responsibilities.ts'

/** What comes in one answer is of the same instant. */
const READ = { isolationLevel: 'repeatable read', readOnly: true } as const

export function peopleRoutes(api: Api, dependencies: PeopleDependencies & MyRecordDependencies) {
  api.route(peopleEndpoints.getMyRecord, {}, (_input, context) =>
    context.run((tx) => readMyRecord(tx, context.session, dependencies), READ),
  )

  api.route(peopleEndpoints.updateMyRecord, {}, ({ body }, context) =>
    updateMyRecord(context, body, dependencies),
  )

  api.route(peopleEndpoints.listResponsibilities, {}, async (_input, context) => ({
    responsibilities: await context.run(listResponsibilities, READ),
  }))

  api.route(peopleEndpoints.createResponsibility, {}, ({ body }, context) =>
    createResponsibility(context, body, dependencies),
  )

  api.route(peopleEndpoints.updateResponsibility, {}, ({ params, body }, context) =>
    updateResponsibility(context, params.responsibilityId, body, dependencies),
  )

  api.route(peopleEndpoints.deleteResponsibility, {}, async ({ params }, context) => {
    await deleteResponsibility(context, params.responsibilityId)
    return DONE
  })

  api.route(peopleEndpoints.listPeople, {}, async (_input, context) => {
    const viewer = await viewerOf(context, dependencies)
    return { people: await context.run((tx) => readPeople(tx, viewer, dependencies), READ) }
  })

  api.route(peopleEndpoints.getPerson, {}, async ({ params }, context) => {
    const viewer = await viewerOf(context, dependencies)
    return context.run((tx) => readPerson(tx, viewer, dependencies, params.personId), READ)
  })

  api.route(peopleEndpoints.createPerson, {}, ({ body }, context) =>
    createPerson(context, body, dependencies),
  )

  api.route(peopleEndpoints.updatePerson, {}, ({ params, body }, context) =>
    updatePerson(context, params.personId, body, dependencies),
  )

  api.route(peopleEndpoints.deletePerson, {}, async ({ params }, context) => {
    await deletePerson(context, params.personId, dependencies)
    return DONE
  })
}
