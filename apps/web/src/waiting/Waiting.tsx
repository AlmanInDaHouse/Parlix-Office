import type { WaitingItem } from '@office/contracts/api'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { writeApproval, writeTask, writeThing } from '../address.ts'
import { when } from '../format.ts'
import { buttonLook, cx, Failure, Flyout, StatusMark, WHOLE_ROW } from '../ui/index.ts'
import { taskQuery } from '../work/useTask.ts'
import { wayOut } from '../work/words.ts'
import { useDrawing, useWaiting } from './useWaiting.ts'
import { howMany, IS_PENDING, WAITING_LOOK } from './words.ts'

/** «Te esperan 3 cosas», on every page. Each one leads to the desk that asks for it, and there it is solved. */
export function Waiting() {
  const { items, failure } = useWaiting()
  const drawing = useDrawing()
  const isMine = Boolean(items?.length)
  return (
    <div data-mine={isMine || undefined} className="flex">
      <Flyout
        title="Lo que te espera"
        label={failure ? 'No se sabe si te espera algo' : howMany(items?.length)}
        look={cx(
          buttonLook('quiet'),
          'max-lg:text-sm max-sm:px-1.5',
          isMine ? 'font-[620] text-pencil' : 'text-soft',
        )}
      >
        {failure && <Failure {...failure} className="mt-4" />}
        {items?.length === 0 && (
          <p className="mt-2 text-soft">
            Ahora mismo, nada. Cuando un agente necesite tu permiso o una respuesta, saldrá aquí.
          </p>
        )}
        {items && items.length > 0 && (
          <WaitingList items={items} className="mt-4">
            {(item, children) => (
              <Link
                to={drawing}
                // Without the filters there were: they could be leaving out the row it leads to.
                search={({ vista }: { vista?: 'planta' | undefined }) => ({
                  ver: addressOf(item),
                  vista,
                })}
                className={cx('text-mat underline-offset-4 hover:underline', WHOLE_ROW)}
              >
                {children}
              </Link>
            )}
          </WaitingList>
        )}
      </Flyout>
    </div>
  )
}

/** What opens next to the office. Of what has neither a task nor a screen of its own, the desk. */
export const addressOf = ({ kind, id, taskId, desk }: WaitingItem) =>
  kind === 'approval'
    ? writeApproval(id)
    : kind === 'stuck_task' || kind === 'budget_task'
      ? writeTask(id)
      : taskId
        ? writeTask(taskId)
        : desk
          ? writeThing(desk)
          : undefined

export function WaitingList({
  items,
  className,
  children,
}: {
  items: readonly WaitingItem[]
  className?: string
  /** The link of each one, around what it is called. */
  children: (item: WaitingItem, title: string) => ReactNode
}) {
  return (
    <ul className={cx('divide-y divide-line border-line border-y', className)}>
      {items.map((item) => (
        <li key={`${item.kind} ${item.id}`} className="relative py-3 pl-2">
          <Item item={item}>{addressOf(item) ? children(item, item.title) : item.title}</Item>
        </li>
      ))}
    </ul>
  )
}

function Item({ item, children }: { item: WaitingItem; children: ReactNode }) {
  const { kind, id, detail, dueAt } = item
  // Of which limit it is, the list does not say. It is asked for when somebody opens it, and not on every page.
  const task = useQuery({ ...taskQuery(id), enabled: kind === 'budget_task' })
  const stop = kind === 'budget_task' && !task.error ? task.data?.budgetStop : null
  const out = stop ? wayOut(stop) : null
  return (
    <>
      <StatusMark {...WAITING_LOOK[kind]} waits={out?.takesMore !== false} className="text-sm" />
      <p className="wrap-break-word font-[560]">{children}</p>
      {detail && <p className="wrap-break-word text-sm text-soft">{detail}</p>}
      {out && <p className="text-sm text-soft">{out.text}</p>}
      {dueAt && <p className="text-sm text-soft">Caduca {when(dueAt)}.</p>}
      {IS_PENDING.includes(kind) && (
        <p className="text-sm text-soft">
          Pendiente: todavía no se puede resolver desde aquí. Llega en la fase 3.
        </p>
      )}
    </>
  )
}
