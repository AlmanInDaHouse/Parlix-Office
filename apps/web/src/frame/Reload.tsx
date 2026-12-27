import { useState } from 'react'
import { Button } from '../ui/index.ts'

const isServerThere = () =>
  fetch('/', { method: 'HEAD', cache: 'no-store' }).then(
    ({ ok }) => ok,
    () => false,
  )

/**
 * Loads the window again, but only if there is somebody to give it. Without a connection the browser
 * would put its own page instead, and what is still working would be gone too.
 */
export async function reload() {
  if (await isServerThere()) window.location.reload()
}

export function ReloadButton() {
  const [isAsking, setAsking] = useState(false)
  const press = async () => {
    setAsking(true)
    await reload()
    setAsking(false)
  }
  return (
    <Button busy={isAsking && 'Volviendo a cargar…'} onClick={() => void press()}>
      Volver a cargar
    </Button>
  )
}
