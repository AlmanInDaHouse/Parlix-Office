import { useQuery } from '@tanstack/react-query'
import { read } from '../api/queries.ts'
import { useLive } from '../live/store.ts'
import { isKept } from '../work/useTask.ts'

export const approvalQuery = (approvalId: string) => read('getApproval', { params: { approvalId } })

/** One that has stopped being readable is not kept on the screen, although it had already come. */
export function useApproval(approvalId: string | null) {
  const { data, error, refetch } = useQuery({
    ...approvalQuery(approvalId ?? ''),
    enabled: approvalId !== null,
  })
  const isHidden = isKept(error)
  return {
    approval: isHidden ? undefined : data,
    isHidden,
    failure: error && !isHidden && !data ? { error, onRetry: () => void refetch() } : null,
  }
}

/** Whether a person has stopped it. Its request does not say it, and nothing is done for it meanwhile. */
export const useIsHalted = (agentId: string) =>
  useLive(({ snapshot }) => snapshot?.agents.find((agent) => agent.agentId === agentId)?.halted) ??
  false
