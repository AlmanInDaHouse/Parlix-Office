import { Standalone } from '../frame/Standalone.tsx'
import { buttonLook, Pending } from '../ui/index.ts'

const TEXTS = {
  'signed-out': {
    title: 'Todavía no has entrado',
    text: 'Para ver la oficina de tu empresa tienes que entrar con tu cuenta.',
    pending: 'La pantalla para entrar.',
  },
  'no-company': {
    title: 'Tu cuenta no está en ninguna empresa',
    text: 'Puedes crear la tuya, o pedir que te inviten a la que ya existe.',
    pending: 'Crear una empresa y aceptar una invitación.',
  },
  'no-access': {
    title: 'Ya no tienes acceso a esta oficina',
    text: 'Se ha cerrado la sesión, o alguien te ha quitado el acceso. Pregunta a quien la lleva.',
    pending: null,
  },
}

/** Stands in for the pages of spec 104. The way in below only exists with `pnpm dev`. */
export function SignedOut({ why }: { why: keyof typeof TEXTS }) {
  const { title, text, pending } = TEXTS[why]
  return (
    <Standalone title={title} text={text}>
      {why === 'no-access' && (
        <a className={buttonLook()} href="/">
          Ver si puedo entrar en otra empresa
        </a>
      )}
      {pending && <Pending phase={2}>{pending}</Pending>}
      {import.meta.env.DEV && (
        <div className="border-line border-t pt-6">
          <a className={buttonLook('primary')} href="/api/dev/entrar">
            Entrar como Marta, de Brisa Norte
          </a>
          <p className="mt-3 text-sm text-soft">
            Es la empresa de ejemplo. Este botón solo sale mientras se programa.
          </p>
        </div>
      )}
    </Standalone>
  )
}
