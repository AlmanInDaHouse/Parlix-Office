import { type QueryKey, useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { type ApiCallError, mayPass } from '../api/client.ts'
import { Button, Notice } from '../ui/index.ts'

/**
 * Something that was sent and did not come back well. When the server says no, it has not been done. When there is
 * no answer, or nobody understands it, it may have been: then it says so, and where to look before doing it twice.
 */
export function Unsent({
  error,
  failed,
  unsure,
  children,
  action,
}: {
  error: ApiCallError
  /** «No se ha cancelado». */
  failed: string
  /** «No se sabe si se ha cancelado». */
  unsure: string
  /** What to do before doing it again. */
  children: ReactNode
  action?: ReactNode
}) {
  const isUnsure = mayPass(error)
  return (
    <Notice
      tone="problem"
      isNews
      title={isUnsure ? unsure : failed}
      action={isUnsure ? action : undefined}
    >
      {/* It may be back already, and then it would not be true that there is no connection. */}
      <p>{error.code === 'offline' ? 'Se ha cortado la conexión.' : error.message}</p>
      {isUnsure && <p>{children}</p>}
    </Notice>
  )
}

/** The same, of something that can be asked for again: how it is now says whether it arrived. */
export function UnsentAbout({
  about: { queryKey },
  never,
  look,
  ...unsent
}: Omit<Parameters<typeof Unsent>[0], 'action'> & {
  /** What to ask for, by its query: `taskQuery(id)`. */
  about: { queryKey: QueryKey }
  /** What it says once it has been looked at, and everything is still the same. */
  never: string
  /** «Mirar si ha llegado». */
  look: string
}) {
  const queries = useQueryClient()
  const [state, setState] = useState<'unsure' | 'looking' | 'blind' | 'never'>('unsure')
  // If it had arrived, things are otherwise when the answer comes, and this is not on the page any more.
  const onLook = () => {
    setState('looking')
    queries.refetchQueries({ queryKey, exact: true }, { throwOnError: true }).then(
      () => setState('never'),
      () => setState('blind'),
    )
  }
  if (state === 'never') {
    return (
      <Notice tone="problem" isNews title={never}>
        Puedes volver a intentarlo.
      </Notice>
    )
  }
  return (
    <Unsent
      {...unsent}
      action={
        <Button busy={state === 'looking' && 'Mirándolo…'} onClick={onLook}>
          {look}
        </Button>
      }
    >
      {state === 'blind'
        ? 'Todavía no se puede mirar. Prueba otra vez cuando vuelva la conexión.'
        : unsent.children}
    </Unsent>
  )
}
