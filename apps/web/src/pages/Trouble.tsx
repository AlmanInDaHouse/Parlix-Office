import { Link } from '@tanstack/react-router'
import { ReloadButton } from '../frame/Reload.tsx'
import { Standalone } from '../frame/Standalone.tsx'
import { buttonLook, Notice } from '../ui/index.ts'

export function NotFound() {
  return (
    <Standalone
      title="Esta página no existe"
      text="La dirección está mal escrita, o lo que había aquí ya no está."
    >
      <Link to="/" className={buttonLook('primary')}>
        Ir a la oficina
      </Link>
    </Standalone>
  )
}

/** A mistake of ours. The rest of the page goes on, so it only takes the place of what has failed. */
export function Crashed() {
  return (
    <div className="max-w-xl p-6">
      <Notice tone="problem" isNews title="Esta pantalla ha fallado" action={<ReloadButton />}>
        No se ha perdido nada de lo que estaba guardado.
      </Notice>
    </div>
  )
}
