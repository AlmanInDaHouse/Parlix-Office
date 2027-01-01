import { useInfiniteQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { call } from '../api/client.ts'
import { canSomewhere, useSession } from '../frame/session.ts'
import { Button, Failure, Loading } from '../ui/index.ts'
import { Section } from './Parts.tsx'

/**
 * What the audit log has of a task, for whoever can read it. Without the hours, which it does have: next to when the
 * task was asked for they would say how long each person took (section 12), and no screen about a task does.
 */
export function Audit({ taskId, level }: { taskId: string; level: 2 | 3 }) {
  const [isOpen, setOpen] = useState(false)
  if (!canSomewhere(useSession(), 'audit.read')) return null
  return (
    <Section title="Auditoría" level={level}>
      <details onToggle={({ currentTarget }) => setOpen(currentTarget.open)}>
        <summary className="w-fit cursor-pointer text-mat underline-offset-4 hover:underline pointer-coarse:py-3">
          Ver quién hizo qué en esta tarea
        </summary>
        {isOpen && <Entries taskId={taskId} />}
      </details>
    </Section>
  )
}

function Entries({ taskId }: { taskId: string }) {
  const query = { taskId, limit: 50 }
  const { data, error, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } = useInfiniteQuery(
    {
      queryKey: ['listAudit', query],
      queryFn: ({ pageParam }) => call('listAudit', { query: { ...query, cursor: pageParam } }),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: ({ nextCursor }) => nextCursor ?? undefined,
    },
  )
  if (!data) {
    return error ? (
      <Failure error={error} onRetry={() => void refetch()} className="mt-4" />
    ) : (
      <Loading className="mt-4">Buscando lo que quedó apuntado…</Loading>
    )
  }
  const entries = data.pages.flatMap((page) => page.entries)
  if (entries.length === 0) {
    return <p className="mt-4">No hay nada apuntado que puedas ver.</p>
  }
  return (
    <div className="mt-4 space-y-4">
      <p className="max-w-prose text-sm text-soft">
        De lo último a lo primero. No lleva las horas: con ellas se sabría cuánto tardó cada
        persona.
      </p>
      <ol aria-label="Lo que quedó apuntado" className="divide-y divide-line border-line border-y">
        {entries.map(({ id, actor, text, details, approvedBy }) => (
          <li key={id} className="wrap-break-word py-3">
            <p>
              <span className="font-[560]">{actor.label}</span> {text}
            </p>
            {(details.length > 0 || approvedBy) && (
              <dl className="text-sm text-soft">
                {details.map(({ label, value }) => (
                  <div key={label}>
                    <dt className="inline">{label}: </dt>
                    <dd className="inline">{value}</dd>
                  </div>
                ))}
                {approvedBy && (
                  <div>
                    <dt className="inline">Con permiso de: </dt>
                    <dd className="inline">{approvedBy.label}</dd>
                  </div>
                )}
              </dl>
            )}
          </li>
        ))}
      </ol>
      {hasNextPage && (
        <Button busy={isFetchingNextPage && 'Buscando más…'} onClick={() => void fetchNextPage()}>
          Ver más
        </Button>
      )}
    </div>
  )
}
