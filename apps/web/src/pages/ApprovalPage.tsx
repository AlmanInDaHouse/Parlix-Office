import { useParams } from '@tanstack/react-router'
import { ApprovalView } from '../approvals/ApprovalView.tsx'
import { useApproval } from '../approvals/useApproval.ts'
import { titleOf } from '../approvals/words.ts'
import { PageTitle } from '../frame/PageTitle.tsx'
import { Failure, Loading } from '../ui/index.ts'
import { Hidden } from '../work/Hidden.tsx'

/** What an agent asks permission for, on a page of its own: to be sent to somebody, or read with room. */
export default function ApprovalPage() {
  const { approvalId = '' } = useParams({ strict: false })
  const { approval, isHidden, failure } = useApproval(approvalId)
  return (
    <div className="h-full space-y-6 overflow-y-auto bg-card p-6 lg:p-10">
      {approval && (
        <>
          <PageTitle page={`approval ${approvalId}`}>{titleOf(approval)}</PageTitle>
          <ApprovalView key={approvalId} approval={approval} />
        </>
      )}
      {isHidden && (
        <>
          <PageTitle page={`hidden ${approvalId}`}>No puedes ver esta petición</PageTitle>
          <Hidden what="approval" />
        </>
      )}
      {failure && <Failure {...failure} title="La petición no se ha podido cargar" />}
      {!approval && !isHidden && !failure && <Loading>Buscando la petición…</Loading>}
    </div>
  )
}
