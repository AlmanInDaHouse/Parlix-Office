import { type ComponentType, type ReactNode, useCallback, useEffect, useState } from 'react'
import { Button, Loading, Notice } from '../ui/index.ts'
import { reload } from './Reload.tsx'

export interface LazyPage {
  (): ReactNode
  /** Its file, before anybody opens it. It fails if the file does not come. */
  bring: () => Promise<void>
}

/**
 * A page in a file of its own. If the file does not come it says so in its place, with everything else
 * still around. The router would load the whole window again, and without a connection that leaves the
 * person with nothing.
 */
export function lazyPage(
  load: () => Promise<{ default: ComponentType }>,
  waiting = 'Abriendo la página…',
): LazyPage {
  let Page: ComponentType | undefined
  const bring = async () => {
    Page ??= (await load()).default
  }

  function LazyPage() {
    const [state, setState] = useState<'coming' | 'here' | 'lost' | 'again'>('coming')
    const open = useCallback(
      () =>
        bring().then(
          () => setState('here'),
          () => setState('lost'),
        ),
      [],
    )
    useEffect(() => {
      if (!Page) void open()
    }, [open])

    if (Page) return <Page />
    if (state === 'coming') return <Loading className="p-6">{waiting}</Loading>
    const tryAgain = async () => {
      setState('again')
      await open()
      // If the server is there and the file is not, there is a newer version and this window is old.
      if (!Page) await reload()
    }
    return (
      <Notice
        tone="problem"
        isNews
        title="Esta página no ha llegado"
        className="m-6 max-w-md"
        action={
          <Button busy={state === 'again' && 'Intentándolo…'} onClick={() => void tryAgain()}>
            Volver a intentar
          </Button>
        }
      >
        Puede que no haya conexión. Lo demás sigue funcionando.
      </Notice>
    )
  }
  return Object.assign(LazyPage, { bring })
}
