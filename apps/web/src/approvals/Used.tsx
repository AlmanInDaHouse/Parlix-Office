import type { DataUsed } from '@office/contracts'
import type { ReactNode } from 'react'
import { DocumentLink, TaskLink } from '../work/links.tsx'
import { CLOSED } from './words.ts'

const KINDS: Record<DataUsed['kind'], string> = {
  mail: 'Correo',
  document: 'Documento',
  client: 'Cliente',
  person: 'Ficha de una persona',
  responsibility: 'De qué se encarga cada uno',
  device: 'Equipo',
  task: 'Tarea',
}

/**
 * What the agent had in front when it asked. Also what whoever is looking cannot open: they have to know that there
 * was something else before they decide.
 */
export function Used({ data, isBeside }: { data: readonly DataUsed[]; isBeside: boolean }) {
  if (data.length === 0) return <p>No ha usado ningún dato de la empresa.</p>
  return (
    <ul className="divide-y divide-line border-line border-y">
      {data.map((one) => (
        <li key={`${one.kind} ${one.id}`} className="relative py-3">
          <div className="wrap-break-word">{nameOf(one, isBeside)}</div>
          <p className="text-sm text-soft">
            {[
              KINDS[one.kind],
              !one.trusted && 'Escrito fuera de la empresa',
              one.sensitivity === 'sensitive' && 'Con datos delicados',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </li>
      ))}
    </ul>
  )
}

function nameOf({ kind, id, label }: DataUsed, isBeside: boolean): ReactNode {
  if (label === CLOSED) return label
  if (kind === 'document') {
    return (
      <DocumentLink documentId={id} fills>
        {label}
      </DocumentLink>
    )
  }
  if (kind === 'task') {
    return (
      <TaskLink taskId={id} isBeside={isBeside} fills>
        {label}
      </TaskLink>
    )
  }
  return label
}
