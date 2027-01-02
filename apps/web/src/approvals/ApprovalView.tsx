import type { Approval } from '@office/contracts/api'
import { can } from '@office/contracts/api'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { writeApproval } from '../address.ts'
import { type ApiCallError, mayPass } from '../api/client.ts'
import { write } from '../api/queries.ts'
import { isSameText } from '../drafts.ts'
import { when } from '../format.ts'
import { useSession } from '../frame/session.ts'
import { announce, Button, Fact, Facts, Notice, StatusMark } from '../ui/index.ts'
import { PartyLink, TaskLink } from '../work/links.tsx'
import { Section } from '../work/Parts.tsx'
import { UnsentAbout } from '../work/Unsent.tsx'
import { ChangedHere, Replaced } from './Changed.tsx'
import { Decision } from './Decision.tsx'
import {
  type Act,
  type Deciding,
  dropDeciding,
  keepDeciding,
  useDeciding,
  useDecidings,
} from './draft.ts'
import { WhoRuns } from './links.tsx'
import { Preview } from './Preview.tsx'
import { Used } from './Used.tsx'
import { approvalQuery, useIsHalted } from './useApproval.ts'
import { decidedWhen, lookOf, whatHappened } from './words.ts'

/**
 * What an agent asks permission for, on its page and next to the office: first what it will do, word by word, then
 * why, with what and who says that it has to ask, and then the decision. Give it a `key` with its identifier.
 */
export function ApprovalView({
  approval,
  isBeside = false,
}: {
  approval: Approval
  isBeside?: boolean
}) {
  const session = useSession()
  const { id, status, agentId, agentName, departmentId, taskId, taskTitle } = approval
  const { action, ruleText, expiresAt } = approval
  const draft = useDeciding(id)
  const mayDecide = can(session, 'approvals.decide', departmentId)
  const isPending = status === 'pending'
  const isHalted = useIsHalted(agentId)

  // What they have read is what they can approve. If it is not the same any more, first they have to see it.
  const [seen, setSeen] = useState(draft.from ?? approval)
  const hasChanged = isPending && seen.contentHash !== approval.contentHash

  const top = useRef<HTMLDivElement>(null)
  // The page goes with the keyboard: what they have pressed is at the bottom, and what comes of it at the top.
  const goToTop = useCallback(() => top.current?.focus(), [])
  const { decide, revise, hasActed } = useActs(approval)
  // What they have pressed goes away with the decision: the keyboard goes to how it is now, unless they have gone
  // on to something else. And whoever had it open without deciding anything is told.
  const last = useRef(status)
  // As soon as it is drawn: a moment later the app gives the keyboard to whatever was around what has gone.
  useLayoutEffect(() => {
    if (last.current === status) return
    last.current = status
    const { activeElement } = document
    if (hasActed.current) {
      if (!activeElement || activeElement === document.body) goToTop()
    } else if (!hasWritten(draft)) announce(whatHappened(approval))
    hasActed.current = false
  }, [status, approval, draft, goToTop, hasActed])

  // It took the decision away from under their hands, and why is told at the top.
  useLayoutEffect(() => {
    if (hasChanged && document.activeElement === document.body) goToTop()
  }, [hasChanged, goToTop])

  // Where the keyboard goes back to when they leave the text as it was.
  const [isBack, setBack] = useState(false)
  const canChange = isPending && mayDecide && action.tool === 'mail.reply'

  const level = isBeside ? 3 : 2
  const at = decidedWhen(approval)
  return (
    <div className="@container">
      {/* With room, the decision goes under what it is about; without it, after everything there is to know. */}
      <div className="grid gap-x-12 gap-y-8 @3xl:grid-cols-[minmax(0,1fr)_20rem] @3xl:grid-rows-[auto_1fr]">
        <div className="min-w-0 space-y-6">
          <div ref={top} tabIndex={-1} className="scroll-mt-24 space-y-1 outline-none">
            <StatusMark
              {...lookOf(approval, mayDecide)}
              waits={isPending && mayDecide}
              className="text-lg"
            />
            <p className="wrap-break-word max-w-prose whitespace-pre-wrap text-soft">
              {whatHappened(approval, isHalted)}
            </p>
            {at && <p className="text-sm text-soft">Fue {at}.</p>}
          </div>
          {!isPending && <Aftermath approval={approval} isBeside={isBeside} onDone={goToTop} />}
          {hasChanged && (
            <ChangedHere
              before={seen}
              now={approval}
              isWriting={draft.text !== null}
              onSeen={() => {
                setSeen(approval)
                setBack(false)
                keepDeciding(id, { from: approval, failure: null })
                goToTop()
              }}
            />
          )}
          {isPending && !hasChanged && draft.failure?.act === 'revise' && (
            <Failed approvalId={id} {...draft.failure} />
          )}
          <Preview
            approval={approval}
            level={level}
            canChange={canChange}
            hasChanged={hasChanged}
            onSave={revise}
            onLeave={() => setBack(true)}
          />
        </div>

        <div className="min-w-0 space-y-6 @3xl:row-span-2">
          <Facts>
            <Fact name="Lo pide">
              <PartyLink
                party={{ type: 'agent', id: agentId, label: agentName }}
                isBeside={isBeside}
              />
            </Fact>
            {taskId && taskTitle && (
              <Fact name="Para la tarea">
                <TaskLink taskId={taskId} isBeside={isBeside}>
                  {taskTitle}
                </TaskLink>
              </Fact>
            )}
            {isPending && expiresAt && (
              <Fact name="Caduca">
                {when(expiresAt)}
                <span className="block text-sm text-soft">Lo que caduca no se hace.</span>
              </Fact>
            )}
          </Facts>
          <Section title="Por qué" level={level}>
            <div className="wrap-break-word space-y-3">
              <p className="whitespace-pre-wrap">Dice el agente: «{action.reason}»</p>
              <p>
                <span className="lettering-label block text-sm text-soft">
                  Por qué tiene que pedir permiso
                </span>
                {ruleText}
              </p>
            </div>
          </Section>
          <Section title="Con qué datos" level={level}>
            <Used data={action.dataUsed} isBeside={isBeside} />
          </Section>
        </div>

        {isPending && !mayDecide && (
          <Notice title="No te toca decidirlo a ti" className="max-w-3xl self-start">
            Puede decidirlo <WhoRuns id={departmentId} />.
          </Notice>
        )}
        {/* While the text is being changed, to approve would let out the other one. */}
        {isPending && mayDecide && !hasChanged && draft.text === null && (
          <div className="min-w-0 max-w-3xl space-y-4">
            {draft.failure && draft.failure.act !== 'revise' && (
              <Failed approvalId={id} {...draft.failure} />
            )}
            <Decision
              approval={approval}
              body={canChange ? String(action.args.body ?? '') : null}
              isBack={isBack}
              onDecide={decide}
            />
          </div>
        )}
      </div>
    </div>
  )
}

const hasWritten = ({ text, note }: Deciding) => text !== null || note.trim() !== ''

/** What can be done with it. It is always done to what is on the screen, and its fingerprint goes along. */
function useActs({ id, contentHash }: Approval) {
  const navigate = useNavigate()
  const queries = useQueryClient()
  const deciding = useMutation(write('decideApproval'))
  const revising = useMutation(write('reviseApproval'))
  const hasActed = useRef(false)
  const isHere = useRef(true)
  useEffect(() => {
    isHere.current = true
    return () => {
      isHere.current = false
    }
  }, [])

  /** Also if they go somewhere else meanwhile: what they had written is not lost if it turns out badly. */
  const send = async (act: Act, what: () => Promise<Approval>) => {
    // Not as it was when this was drawn: pressed twice in a row, it has not been drawn again.
    if (useDecidings.getState()[id]?.sending) return undefined
    keepDeciding(id, { sending: act, failure: null })
    hasActed.current = true
    try {
      const answer = await what()
      queries.setQueryData(approvalQuery(answer.id).queryKey, answer)
      // Not before it is on the screen: until then, there is a button to press it again.
      await new Promise((drawn) => setTimeout(drawn))
      dropDeciding(id)
      return answer
    } catch (error) {
      keepDeciding(id, { sending: null, failure: { act, error: error as ApiCallError } })
      hasActed.current = false
      return undefined
    }
  }
  const goTo = (next: Approval) => {
    if (!isHere.current) return
    announce('Cambiado. Ahora hay que aprobar el texto nuevo.')
    // In the place of this one: there is nothing in it to come back to.
    void navigate({ to: '.', replace: true, ...placeOf(next.id) })
  }
  return {
    hasActed,
    /** With a reason it is a no, and without it a yes. */
    decide: (note: string | null) =>
      void send(note === null ? 'approve' : 'reject', () =>
        deciding.mutateAsync({
          params: { approvalId: id },
          body:
            note === null
              ? { contentHash, decision: 'approved', note }
              : { contentHash, decision: 'rejected', note },
        }),
      ),
    revise: (body: string) =>
      void send('revise', () =>
        revising.mutateAsync({ params: { approvalId: id }, body: { contentHash, args: { body } } }),
      ).then((next) => next && goTo(next)),
  }
}

/** To the same place, with another one: on its page or next to the office. */
const placeOf = (approvalId: string) => ({
  params: (now: object) => ('approvalId' in now ? { ...now, approvalId } : now),
  search: (now: object) =>
    'ver' in now && now.ver ? { ...now, ver: writeApproval(approvalId) } : now,
})

/** What was sent and did not come back well. A no of the server is a no; without an answer, nobody knows. */
function Failed({ approvalId, act, error }: { approvalId: string; act: Act; error: ApiCallError }) {
  const isChange = act === 'revise'
  return (
    <UnsentAbout
      key={`${act} ${error.code}`}
      error={error}
      about={approvalQuery(approvalId)}
      failed={isChange ? 'El cambio no se ha guardado' : 'Tu decisión no se ha guardado'}
      unsure={
        isChange ? 'No se sabe si tu cambio ha llegado' : 'No se sabe si tu decisión ha llegado'
      }
      never={isChange ? 'Tu cambio no ha llegado' : 'Tu decisión no ha llegado'}
      look="Mirar si ha llegado"
    >
      Míralo antes de repetirla.
    </UnsentAbout>
  )
}

/** Whether what this person sent, and never came back, is what has been decided. */
function isItTheirs({ status, decided }: Approval, { note, failure }: Deciding, userId: string) {
  if (!failure || !mayPass(failure.error) || decided?.by.id !== userId) return false
  if (failure.act === 'approve') return status === 'approved'
  return failure.act === 'reject' && status === 'rejected' && isSameText(note, decided.note)
}

/**
 * Once it is over: what this person had half way, which only they can take away; and, if what they sent had got
 * there after all, that it had.
 */
function Aftermath({
  approval,
  isBeside,
  onDone,
}: {
  approval: Approval
  isBeside: boolean
  /** Whoever was here has nothing left here: the keyboard has to go somewhere. */
  onDone: () => void
}) {
  const { id, status, decided, supersededBy } = approval
  const { user } = useSession()
  const navigate = useNavigate()
  const draft = useDeciding(id)
  const { failure, sending, text, note } = draft
  const hasArrived = isItTheirs(approval, draft, user.id)
  useEffect(() => {
    if (!hasArrived) return
    dropDeciding(id)
    announce('Tu decisión ha llegado.')
    onDone()
  }, [hasArrived, id, onDone])
  // The change that was cut: the new one has this text, so it was theirs.
  const mayBeTheirs =
    failure?.act === 'revise' && mayPass(failure.error) && decided?.by.id === user.id
  const onNext = useCallback(
    (next: Approval) => {
      if (!mayBeTheirs || !isSameText(String(next.action.args.body ?? ''), text)) return
      dropDeciding(id)
      announce('Tu cambio ha llegado. Ahora hay que aprobar el texto nuevo.')
      void navigate({ to: '.', replace: true, ...placeOf(next.id) })
    },
    [mayBeTheirs, text, id, navigate],
  )

  const left = useRef<HTMLDivElement>(null)
  // Its form has gone with the keyboard inside: they are taken to what they had written there.
  useLayoutEffect(() => {
    if (document.activeElement === document.body) left.current?.focus()
  }, [])
  // It is this same person who is changing it, and the answer is about to come.
  if (sending) return null
  const isLeft = !hasArrived && (failure !== null || hasWritten(draft))
  return (
    <>
      {status === 'superseded' && supersededBy && (
        <Replaced approval={approval} by={supersededBy} isBeside={isBeside} onNext={onNext} />
      )}
      {isLeft && (
        <div ref={left} tabIndex={-1} className="outline-none">
          <Notice
            isNews
            title={whoWasFirst(approval, user.id)}
            action={
              <Button
                isSmall
                onClick={() => {
                  dropDeciding(id)
                  onDone()
                }}
              >
                {hasWritten(draft) ? 'Quitar lo que había escrito' : 'Quitar este aviso'}
              </Button>
            }
          >
            {failure && <p>Lo que has decidido ahora no cuenta.</p>}
            {note.trim() && <Written what="Para rechazarlo habías escrito">{note.trim()}</Written>}
            {text !== null && <Written what="Habías escrito">{text.trim()}</Written>}
          </Notice>
        </div>
      )}
    </>
  )
}

function Written({ what, children }: { what: string; children: ReactNode }) {
  return (
    <p className="wrap-break-word mt-2 whitespace-pre-wrap">
      {what}: «{children}»
    </p>
  )
}

function whoWasFirst({ status, decided }: Approval, userId: string) {
  const isOwn = decided?.by.id === userId
  switch (status) {
    case 'expired':
      return 'Ha caducado antes de que decidieras'
    case 'withdrawn':
      return 'Ya no hace falta decidirlo'
    case 'superseded':
      return isOwn ? 'Ya habías cambiado el texto' : 'Alguien ha cambiado el texto antes que tú'
    default:
      return isOwn ? 'Ya lo habías decidido' : `Ya lo ha decidido ${decided?.by.label ?? 'alguien'}`
  }
}
