import {
  type FormEvent,
  type ReactNode,
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { Announcer } from './Announcer.tsx'
import { Button, CloseButton } from './Button.tsx'
import { cx } from './cx.ts'
import { isEscapeFor, OPENED } from './keyboard.ts'

export interface DialogProps {
  title: string
  /** With Escape, with the cross, or with whatever button of its own calls it. */
  onClose: () => void
  children: ReactNode
  /** Its buttons, the main one first. To send a form that is inside: `type="submit" form="its id"`. */
  footer?: ReactNode
  isWide?: boolean
  /** It is only a question: a screen reader reads its text at once, and not only the title. */
  isQuestion?: boolean
  /** Where the keyboard starts. If nothing is said, by the first field or the first button. */
  startAt?: RefObject<HTMLElement | null>
  /** It is doing what it was asked to. Until it ends there is no way out: leaving would not stop it. */
  isBusy?: boolean
  /** See `useWriting`. */
  isUnsaved?: boolean
}

/**
 * It stops everything else until it is answered, so it is for what cannot go on without an answer.
 * It is open while it is on the page: `{isAsking && <Dialog …>}`. The browser keeps the keyboard
 * inside and takes it back, on closing, to where it was.
 */
export function Dialog({
  title,
  onClose,
  children,
  footer,
  isWide,
  isQuestion,
  startAt,
  isBusy = false,
  isUnsaved,
}: DialogProps) {
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const { leave, hear, question } = useWriting(onClose, isUnsaved)
  useLayoutEffect(() => {
    const node = dialog.current
    node?.showModal()
    startAt?.current?.focus()
    // Taking it off the page without closing it, the browser would not give the keyboard back.
    return () => node?.close()
  }, [startAt])
  const close = () => {
    if (!isBusy) leave()
  }

  return (
    <dialog
      {...OPENED}
      {...hear}
      ref={dialog}
      role={isQuestion ? 'alertdialog' : undefined}
      aria-labelledby={`${id}-title`}
      aria-describedby={isQuestion ? `${id}-body` : undefined}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        // A menu that is open inside goes first, and the browser takes care of it. So does a panel.
        if (event.currentTarget.querySelector(':popover-open')) return
        const inside = event.currentTarget.querySelector('[data-opened]')
        if (inside && isEscapeFor(inside, event.target as Element)) return
        // The browser obeys the second one even if the first one has been turned down.
        event.preventDefault()
        close()
      }}
      // A phone has no Escape: there it is the gesture of going back.
      onCancel={(event) => {
        // A file chooser inside a form also says `cancel` when it is left without choosing.
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        close()
      }}
      // The browser may close it on its own. Whether it goes is decided here, so first it comes back.
      onClose={({ target, currentTarget: node }) => {
        if (target !== node || node.open) return
        node.showModal()
        close()
      }}
      className={cx(
        // The edge is only seen with the high contrast of Windows, where there are no shadows.
        'm-auto border border-transparent max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] flex-col rounded-sheet bg-card text-ink shadow-float backdrop:bg-veil open:flex max-md:mb-0 max-md:w-full max-md:max-w-none max-md:rounded-b-none',
        isWide ? 'md:max-w-3xl' : 'md:max-w-lg',
      )}
    >
      <h2 id={`${id}-title`} className="lettering-title shrink-0 pt-6 pr-16 pl-6 text-lg">
        {title}
      </h2>
      <div id={`${id}-body`} className="min-h-0 overflow-y-auto px-6 pt-3 pb-6">
        {children}
      </div>
      {footer && (
        <div className="flex shrink-0 flex-wrap gap-3 border-line border-t px-6 py-4">{footer}</div>
      )}
      {/* The last one for the keyboard: a form starts by its first field, not by leaving. */}
      <div className="absolute top-4 right-4">
        <CloseButton onClick={close} aria-disabled={isBusy || undefined} />
      </div>
      <Announcer />
      {question}
    </dialog>
  )
}

/**
 * Closing asks first when somebody has written something inside: with a slip of Escape it would be
 * gone. Whatever has changed since it opened counts, except a search. If something else has to decide
 * it (what is written is kept at once, or it has just been saved and this stays open), say `isUnsaved`.
 */
export function useWriting(onClose: () => void, isUnsaved?: boolean) {
  const hasWritten = useRef(false)
  const [isAsking, setAsking] = useState(false)
  const isOwn = ({ target, currentTarget }: FormEvent<HTMLElement>) =>
    // What is written in a dialog that has been opened from here is up to that dialog.
    (target as Element).closest('[data-opened]') === currentTarget
  return {
    leave: () => {
      if (isUnsaved ?? hasWritten.current) setAsking(true)
      else onClose()
    },
    hear: {
      onInput: (event: FormEvent<HTMLElement>) => {
        if (isOwn(event) && !(event.target as Element).matches('[type="search"]')) {
          hasWritten.current = true
        }
      },
      onReset: (event: FormEvent<HTMLElement>) => {
        if (isOwn(event)) hasWritten.current = false
      },
    },
    question: isAsking && (
      <Confirm
        title="¿Cerrar sin guardar?"
        yes="Cerrar sin guardar"
        no="Seguir escribiendo"
        onYes={onClose}
        onNo={() => setAsking(false)}
      >
        Se pierde lo que has escrito.
      </Confirm>
    ),
  }
}

export interface ConfirmProps {
  /** The question, with the name of what it is about: «¿Borrar «Cocina y descanso»?». */
  title: string
  /** What will happen, and whether it can be undone. */
  children: ReactNode
  /** What it does, never «Aceptar»: «Borrar la sala». */
  yes: string
  /** What happens instead: «Dejarla como está». */
  no: string
  onYes: () => void
  onNo: () => void
  /** While it does it, «Borrando…»: then it is too late to say no. */
  busy?: string | false | null
}

/** The keyboard starts on the answer that breaks nothing. */
export function Confirm({ title, children, yes, no, onYes, onNo, busy }: ConfirmProps) {
  const safe = useRef<HTMLButtonElement>(null)
  return (
    <Dialog
      title={title}
      onClose={onNo}
      isQuestion
      isBusy={Boolean(busy)}
      startAt={safe}
      footer={
        <>
          <Button kind="primary" busy={busy} onClick={onYes}>
            {yes}
          </Button>
          <Button ref={safe} busy={busy && no} onClick={onNo}>
            {no}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  )
}
