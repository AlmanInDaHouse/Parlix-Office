/**
 * In the place of what cannot be read. The server does not tell it from what there is not, so this cannot
 * either: it says who can read one, and that the address may be wrong.
 */
const WHO = {
  task: 'La ven quien la pidió, quien la tiene y quien puede leer el trabajo de los departamentos por los que ha pasado.',
  document: 'Los documentos de un departamento los lee quien puede ver su trabajo.',
  approval: 'Lo que pide un agente lo ve quien puede decidirlo y quien puede abrir su tarea.',
}

export function Hidden({ what }: { what: keyof typeof WHO }) {
  return (
    <div className="max-w-prose space-y-3">
      <p>{WHO[what]}</p>
      <p className="text-soft">
        Si te hace falta, pídeselo a quien lleva la empresa en Parlix Office. Si te han pasado un
        enlace, mira también que esté entero.
      </p>
    </div>
  )
}
