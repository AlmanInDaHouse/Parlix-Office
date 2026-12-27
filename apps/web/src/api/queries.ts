import type { Endpoint, EndpointName, Endpoints } from '@office/contracts/api'
import { mutationOptions, type Query, type QueryClient, queryOptions } from '@tanstack/react-query'
import { reloadOffice } from '../live/connect.ts'
import {
  type ApiCallError,
  type Arguments,
  type CallInput,
  type CallOutput,
  call,
} from './client.ts'
import { TOPICS, type Topic } from './topics.ts'

declare module '@tanstack/react-query' {
  interface Register {
    /** Its `message` can always be shown as it is. */
    defaultError: ApiCallError
  }
}

/** `useQuery(read('getTask', { params: { taskId } }))`. It is asked again when what it shows changes. */
export function read<N extends EndpointName>(name: N, ...input: Arguments<Endpoints[N]>) {
  return queryOptions({ queryKey: [name, ...input], queryFn: () => call(name, ...input) })
}

type WriteInput<E extends Endpoint> = object extends CallInput<E> ? undefined : CallInput<E>

/**
 * `useMutation(write('updatePerson'))`. It is not done until what it left out of date has been
 * asked again, so a form never closes over an old list.
 */
export function write<N extends EndpointName>(name: N) {
  return mutationOptions<CallOutput<N>, ApiCallError, WriteInput<Endpoints[N]>>({
    mutationKey: [name],
    mutationFn: (input) => call(name, ...([input] as unknown as Arguments<Endpoints[N]>)),
    onSuccess: (_answer, _input, _before, { client }) => {
      // What is on screen belongs to somebody else, or to another company. Nothing of it is reused.
      if (startsAgain(name)) return window.location.assign('/')
      // Whatever it was, it has left a line in the audit log.
      return markChanged(client, [...TOPICS[name], 'audit'])
    },
  })
}

const startsAgain = (name: EndpointName) => TOPICS[name].includes('company')

const topicsOf = ({ queryKey: [name] }: Query): readonly Topic[] =>
  TOPICS[name as EndpointName] ?? []

/** Asks again for what is on screen and has to do with these; the rest, when somebody opens it. */
export function markChanged(queries: QueryClient, topics: readonly Topic[]) {
  if (topics.includes('office')) reloadOffice()
  return queries.invalidateQueries({
    predicate: (query) => topicsOf(query).some((topic) => topics.includes(topic)),
  })
}

export const markAllChanged = (queries: QueryClient) =>
  queries.invalidateQueries({ predicate: (query) => topicsOf(query).length > 0 })
