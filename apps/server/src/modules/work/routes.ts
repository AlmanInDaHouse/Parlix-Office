import { workEndpoints } from '@office/contracts/api'
import type { Api } from '../../http/api.ts'
import { answerQuestion, createTask } from './ask.ts'
import { readStepContext } from './knew.ts'
import { listTasks } from './list.ts'
import { cancelTask, resumeTask } from './manage.ts'
import { readTask } from './read.ts'

/** Who can do each thing depends on the task, so it is looked at with the task in front. The chat is spec 204. */
export function workRoutes(api: Api) {
  api.route(workEndpoints.listTasks, {}, ({ query }, context) => listTasks(context, query))

  api.route(workEndpoints.getTask, {}, ({ params }, context) => readTask(context, params.taskId))

  api.route(workEndpoints.createTask, { permission: 'tasks.request' }, ({ body }, context) =>
    createTask(context, body),
  )

  api.route(workEndpoints.cancelTask, {}, ({ params }, context) =>
    cancelTask(context, params.taskId),
  )

  api.route(workEndpoints.resumeTask, {}, ({ params, body }, context) =>
    resumeTask(context, params.taskId, body),
  )

  api.route(workEndpoints.answerQuestion, {}, ({ params, body }, context) =>
    answerQuestion(context, params.questionId, body),
  )

  api.route(workEndpoints.getStepContext, {}, ({ params }, context) =>
    readStepContext(context, params),
  )
}
