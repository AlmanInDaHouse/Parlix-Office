import { can } from '@office/contracts/api'
import { useQueries } from '@tanstack/react-query'
import { useSession } from '../frame/session.ts'
import { buttonLook, cx, Notice, StatusMark, WHOLE_ROW } from '../ui/index.ts'
import { Section } from '../work/Parts.tsx'
import { isKept } from '../work/useTask.ts'
import { ApprovalLink, WhoRuns } from './links.tsx'
import { approvalQuery } from './useApproval.ts'
import { lookOf, titleOf } from './words.ts'

interface OfTask {
  approvalIds: readonly string[]
  isBeside: boolean
}

/** What its agents have asked permission for. Of one that cannot be read, that there is one. */
const useApprovalsOf = (approvalIds: readonly string[]) =>
  useQueries({ queries: approvalIds.map(approvalQuery) }).map(({ data, error }, index) => ({
    id: approvalIds[index] ?? '',
    approval: isKept(error) ? null : data,
  }))

/** What the task is waiting for now, above everything: it does not go on until somebody says yes or no. */
export function AsksPermission({ approvalIds, isBeside }: OfTask) {
  const session = useSession()
  return useApprovalsOf(approvalIds).map(({ id, approval }) => {
    if (approval?.status !== 'pending') return null
    const { agentName, departmentId } = approval
    const isMine = can(session, 'approvals.decide', departmentId)
    const link = (
      <ApprovalLink
        approvalId={id}
        isBeside={isBeside}
        className={buttonLook(isMine ? 'primary' : 'secondary')}
      >
        Ver qué quiere hacer
      </ApprovalLink>
    )
    return isMine ? (
      <div key={id} data-mine className="cloud space-y-3 p-4">
        <p className="wrap-break-word font-[560]">
          {agentName} espera tu permiso para «{titleOf(approval)}».
        </p>
        {link}
      </div>
    ) : (
      <Notice
        key={id}
        title={`${agentName} ha pedido permiso para «${titleOf(approval)}»`}
        action={link}
      >
        Puede dárselo <WhoRuns id={departmentId} />.
      </Notice>
    )
  })
}

/** All of them, also the ones that are over: what was asked, who decided and what came of it. Without the hours. */
export function PermissionsOfTask({ approvalIds, isBeside, level }: OfTask & { level: 2 | 3 }) {
  const session = useSession()
  const approvals = useApprovalsOf(approvalIds)
  if (approvals.length === 0) return null
  return (
    <Section title="Permisos que ha pedido" level={level}>
      <ul className="divide-y divide-line border-line border-b">
        {approvals.map(({ id, approval }) => {
          const isPending = approval?.status === 'pending'
          const isMine = can(session, 'approvals.decide', approval?.departmentId ?? null)
          return (
            <li key={id} className="wrap-break-word relative py-3 first:pt-0">
              {approval ? (
                <>
                  <ApprovalLink
                    approvalId={id}
                    isBeside={isBeside}
                    className={cx('text-mat underline-offset-4 hover:underline', WHOLE_ROW)}
                  >
                    {titleOf(approval)}
                  </ApprovalLink>
                  <div>
                    <StatusMark {...lookOf(approval, isMine)} waits={isPending && isMine} />
                  </div>
                  {approval.decided?.by.type === 'user' && (
                    <p className="text-sm text-soft">Lo decidió {approval.decided.by.label}</p>
                  )}
                </>
              ) : approval === null ? (
                'Un permiso que no puedes ver'
              ) : (
                <span className="text-soft">Buscándolo…</span>
              )}
            </li>
          )
        })}
      </ul>
    </Section>
  )
}
