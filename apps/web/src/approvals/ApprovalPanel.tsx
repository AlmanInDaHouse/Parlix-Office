import { Link } from '@tanstack/react-router'
import { buttonLook, Failure, Loading, SidePanel } from '../ui/index.ts'
import { Hidden } from '../work/Hidden.tsx'
import { ApprovalView } from './ApprovalView.tsx'
import { useApproval } from './useApproval.ts'
import { titleOf } from './words.ts'

/** What an agent asks permission for, at its desk: next to the office, to the list or to the chart. */
export function ApprovalPanel({
  approvalId,
  onClose,
}: {
  approvalId: string
  onClose: () => void
}) {
  const { approval, isHidden, failure } = useApproval(approvalId)
  return (
    <SidePanel
      kind="Permiso"
      title={
        isHidden ? 'No puedes ver esta petición' : approval ? titleOf(approval) : 'Una petición'
      }
      onClose={onClose}
      // What is half written is still there on coming back.
      isUnsaved={false}
      footer={
        approval && (
          <Link to="/aprobaciones/$approvalId" params={{ approvalId }} className={buttonLook()}>
            Abrir en su página
          </Link>
        )
      }
    >
      {approval && <ApprovalView key={approval.id} approval={approval} isBeside />}
      {isHidden && <Hidden what="approval" />}
      {failure && <Failure {...failure} title="La petición no se ha podido cargar" />}
      {!approval && !isHidden && !failure && <Loading>Buscando la petición…</Loading>}
    </SidePanel>
  )
}
