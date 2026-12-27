import { useState } from 'react'
import { Button } from '../ui/index.ts'

const isServerThere = () =>
  fetch('/', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(5000) }).then(
    ({ ok }) => ok,
    () => false,
  )

/**
 * Loads the window again, but only if there is somebody to give it. Without a connection the browser
 * would put its own page instead, and what is still working would be gone too. Says if it is coming.
 */
export async function reload() {
  const isComing = await isServerThere()
  if (isComing) window.location.reload()
  return isComing
}

export function ReloadButton() {
  const [isAsking, setAsking] = useState(false)
  const press = async () => {
    setAsking(true)
    setAsking(await reload())
  }
  return (
    <Button busy={isAsking && 'Volviendo a cargar…'} onClick={() => void press()}>
      Volver a cargar
    </Button>
  )
}
