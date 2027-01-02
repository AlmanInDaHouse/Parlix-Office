import { commsEndpoints } from '@office/contracts/api'
import type { Api } from '../../http/api.ts'
import type { MailFacts } from './facts.ts'
import { listOutgoing, resolveMail } from './outgoing.ts'
import { listThreads, readThread } from './read-threads.ts'
import { readMailbox, setMailbox } from './set-mailbox.ts'

/** Who can see each thread, and decide about each mail, depends on which one it is: it is looked at with it in front. */
export function commsRoutes(api: Api, facts: MailFacts) {
  api.route(commsEndpoints.getMailbox, {}, (_input, context) => readMailbox(context))

  api.route(commsEndpoints.setMailbox, { permission: 'agents.edit' }, ({ body }, context) =>
    setMailbox(context, body),
  )

  api.route(commsEndpoints.listMailThreads, {}, ({ query }, context) =>
    listThreads(context, query, facts),
  )

  api.route(commsEndpoints.getMailThread, {}, ({ params }, context) =>
    readThread(context, params.threadId, facts),
  )

  api.route(commsEndpoints.listOutgoing, {}, ({ query }, context) =>
    listOutgoing(context, query, facts),
  )

  api.route(commsEndpoints.resolveOutgoing, {}, ({ params, body }, context) =>
    resolveMail(context, params.outgoingId, body.outcome, facts),
  )
}
