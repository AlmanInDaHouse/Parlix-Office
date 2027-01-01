import type { Action } from '@office/contracts'
import type { Approval } from '@office/contracts/api'
import { useEffect } from 'react'
import { Button, buttonLook, Notice } from '../ui/index.ts'
import { ApprovalLink } from './links.tsx'
import { useApproval } from './useApproval.ts'
import { changesBetween } from './words.ts'

/** What is not as it was, with how it is now. Of a whole text only that it has changed: it is right there. */
function Changes({ before, now, showsText }: { before: Action; now: Action; showsText: boolean }) {
  const changes = changesBetween(before, now)
  if (changes.length === 0) return <p>Dice lo mismo que antes.</p>
  return (
    <div>
      <p>Ha cambiado:</p>
      <ul className="list-disc space-y-1 pl-5">
        {changes.map(({ name, value, isLong }) => (
          <li key={name} className="wrap-break-word">
            {name}
            {(!isLong || showsText) && (
              <>
                . Ahora: <span className="whitespace-pre-wrap font-[560]">{value}</span>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * What was going to be done is another thing since this person began to look at it. Until they say that they have
 * seen it there is nothing to press: what they were about to approve is not there any more.
 */
export function ChangedHere({
  before,
  now,
  isWriting,
  onSeen,
}: {
  before: Approval
  now: Approval
  /** Their own text is in the place of the new one, so the new one has to be told. */
  isWriting: boolean
  onSeen: () => void
}) {
  return (
    <Notice
      tone="problem"
      isNews
      title="Ha cambiado lo que se va a hacer"
      action={
        <Button kind="primary" onClick={onSeen}>
          Ya lo he visto
        </Button>
      }
    >
      <Changes before={before.action} now={now.action} showsText={isWriting} />
      <p className="mt-2">Léelo otra vez antes de decidir.</p>
    </Notice>
  )
}

/** Of one that has been changed: what is different in the one that took its place, and the way to it. */
export function Replaced({
  approval: { action },
  by,
  isBeside,
  onNext,
}: {
  approval: Approval
  by: string
  isBeside: boolean
  /** The new one, once it is known. */
  onNext: (next: Approval) => void
}) {
  const { approval: next, isHidden } = useApproval(by)
  useEffect(() => {
    if (next) onNext(next)
  }, [next, onNext])
  if (isHidden) return <p className="text-soft">La petición nueva no puedes verla.</p>
  return (
    <div className="space-y-3">
      {next && <Changes before={action} now={next.action} showsText={false} />}
      <ApprovalLink approvalId={by} isBeside={isBeside} className={buttonLook()}>
        Ver la petición nueva
      </ApprovalLink>
    </div>
  )
}
