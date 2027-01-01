import { useNavigate, useSearch } from '@tanstack/react-router'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { readApproval, readTask, readThing, type Thing, writeThing } from '../address.ts'
import { ApprovalPanel } from '../approvals/ApprovalPanel.tsx'
import { useApproval } from '../approvals/useApproval.ts'
import { announce, Failure, Loading, Notice, SidePanel } from '../ui/index.ts'
import { deskOf, useWaiting } from '../waiting/useWaiting.ts'
import { TaskPanel } from '../work/TaskPanel.tsx'
import { type Found, find, goneText } from './find.ts'
import { Sheet } from './Sheet.tsx'
import { useOffice } from './useOffice.ts'

/** What it is called while nobody knows which one it is. */
const KINDS: Record<Thing['type'], string> = {
  agent: 'Agente',
  person: 'Persona',
  room: 'Sala',
  object: 'Objeto',
  device: 'Equipo',
}
const kindOf = (found: Found) =>
  found.type === 'object' && found.isDevice ? KINDS.device : KINDS[found.type]

/**
 * What the address asks to see, `?ver=agent:…`, as a panel to put next to the page. The same one in the
 * office, in the list and in the chart. When what it asks for is not there, it says so and closes.
 *
 * A task, `?ver=task:…`, and what an agent asks permission for, `?ver=approval:…`, are no things of the office:
 * each has its own panel, and it says by itself that it cannot be seen.
 */
export function useInspector({ foot }: { foot?: (found: Found) => ReactNode } = {}) {
  const { ver } = useSearch({ strict: false })
  const navigate = useNavigate()
  const { snapshot, plan, failure } = useOffice()
  const asked = readThing(ver)
  const taskId = readTask(ver)
  const approvalId = readApproval(ver)
  // Of an agent or of a person there is something to say also without the plan.
  const isEnough =
    plan !== undefined || (failure && (asked?.type === 'agent' || asked?.type === 'person'))
  const office = snapshot && isEnough ? { snapshot, plan } : null
  const found = asked && office && find(asked, office)
  const isGone =
    ver !== undefined && !taskId && !approvalId && !found && (!asked || office !== null)

  // The desk that asks for what is open, which is where one has to be looking.
  const { items } = useWaiting()
  const { approval } = useApproval(approvalId)
  const desk: Thing | null = approval
    ? { type: 'agent', id: approval.agentId }
    : taskId
      ? deskOf(items, taskId)
      : null

  const last = useRef<{ ver: string; name: string } | null>(null)
  const [gone, setGone] = useState<string | null>(null)
  const name = found?.name
  useEffect(() => {
    if (!ver || !name) return
    last.current = { ver, name }
    setGone(null)
  }, [ver, name])
  useEffect(() => {
    if (!ver || !isGone) return
    const { type } = readThing(ver) ?? { type: 'object' }
    const text = goneText(type, last.current?.ver === ver ? last.current.name : undefined)
    setGone(text)
    announce(text)
    // Not one more place to go back to: there is nothing in it.
    void navigate({ to: '.', search: (now) => ({ ...now, ver: undefined }), replace: true })
  }, [ver, isGone, navigate])

  const show = (thing: Thing | null) => {
    if (!thing && !ver) return
    void navigate({
      to: '.',
      search: (now) => ({ ...now, ver: thing ? writeThing(thing) : undefined }),
    })
  }
  return {
    found,
    /** The task that is open, if that is what there is. */
    taskId,
    /** The desk that asks for what is open, when it is that and no thing of the office. */
    desk: desk && snapshot && find(desk, { snapshot, plan }),
    show,
    /** For the top of what is next to the panel. */
    gone: gone && !ver && <Notice title={gone} className="mb-6" />,
    /** Null when nothing is asked for, and then all the room is for the page. */
    panel: taskId ? (
      <TaskPanel key={ver} taskId={taskId} onClose={() => show(null)} />
    ) : approvalId ? (
      <ApprovalPanel key={ver} approvalId={approvalId} onClose={() => show(null)} />
    ) : asked && !isGone ? (
      <SidePanel
        key={ver}
        kind={found ? kindOf(found) : undefined}
        title={found?.name ?? KINDS[asked.type]}
        onClose={() => show(null)}
        footer={found?.place && foot?.(found)}
      >
        <div className="space-y-6">
          {found && office && <Sheet found={found} office={office} />}
          {failure && <Failure {...failure} title="La planta no se ha podido cargar" />}
          {!found && !failure && <Loading>Buscándolo en la oficina…</Loading>}
        </div>
      </SidePanel>
    ) : null,
  }
}
