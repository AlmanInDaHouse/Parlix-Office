const TEXTS = {
  'signed-out': {
    title: 'Todavía no has entrado',
    text: 'La pantalla para entrar está pendiente: llega con las cuentas, en la fase 2.',
  },
  'no-company': {
    title: 'Tu cuenta no está en ninguna empresa',
    text: 'Crear una empresa y aceptar una invitación están pendientes: llegan en la fase 2.',
  },
  'no-access': {
    title: 'Ya no tienes acceso a esta oficina',
    text: 'Se ha cerrado la sesión, o alguien te ha quitado el acceso. Pregunta a quien la lleva.',
  },
}

/** Stands in for the pages of spec 104. The way in below only exists with `pnpm dev`. */
export function SignedOut({ why }: { why: keyof typeof TEXTS }) {
  const { title, text } = TEXTS[why]
  return (
    <main className="mx-auto max-w-lg px-6 py-24">
      <h1 className="lettering-title text-2xl">{title}</h1>
      <p className="mt-3 text-soft">{text}</p>
      {why === 'no-access' && (
        <p className="mt-3">
          <a className="underline" href="/">
            Ver si puedo entrar en otra empresa
          </a>
        </p>
      )}
      {import.meta.env.DEV && (
        <p className="mt-8 border-line border-t pt-6">
          <a
            className="inline-block rounded-sheet bg-mat px-4 py-2 text-on-mat"
            href="/api/dev/entrar"
          >
            Entrar como Marta, de Brisa Norte
          </a>
          <span className="mt-3 block text-soft text-sm">
            Es la empresa de ejemplo. Este botón solo sale mientras se programa.
          </span>
        </p>
      )}
    </main>
  )
}
