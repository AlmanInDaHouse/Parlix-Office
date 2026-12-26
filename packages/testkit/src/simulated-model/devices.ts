import type { ToolInput, ToolOutput } from '@office/contracts'
import { plain } from './turn.ts'

type Found = ToolOutput<'devices.find'>
type Device = Found['devices'][number]

export const aboutDevices = (question: string) =>
  /ordenador|portatil|equipos?\b|servidor|impresora|windows|firefox|\b(nb|pc|srv|imp)-/.test(
    plain(question),
  )

/** «¿Qué equipos siguen con Windows 10?» → a program. «…sin KeePassXC» → the other way round. */
export function askFor(question: string): ToolInput<'devices.find'> {
  const label = /\b[A-Z]{2,3}-(?:[A-Z]{2,3}-)?\d+\b/.exec(question)?.[0]
  if (label) return { query: label, program: null, without: null }
  const product = '([A-ZÁÉÍÓÚ][\\w.+-]*(?: [A-Z\\d][\\w.+-]*)*)'
  const without = new RegExp(`(?:sin|no tienen?|no llevan?) ${product}`).exec(question)?.[1]
  if (without) return { query: '', program: null, without }
  const program = new RegExp(
    `(?:con|llevan?|tienen?|usan?|version(?:es)? de|versión de|instalado) ${product}`,
  ).exec(question)?.[1]
  if (program) return { query: '', program, without: null }
  const person = new RegExp(`(?: de| usa| tiene) ${product}\\W*$`).exec(question)?.[1]
  return { query: person ?? '', program: null, without: null }
}

/** Says what it found. What cannot be told from the inventory, it does not make up. */
export function describeDevices(question: string, { total, devices }: Found): string {
  const asked = plain(question)
  const fits = devices.filter(filterOf(asked))
  if (fits.length === 0) return 'No hay ningún equipo así en el inventario.'
  const lines = fits.slice(0, 12).map((device) => {
    const versions = device.matches.map((m) => `${m.name} ${m.version ?? ''}`.trim()).join(', ')
    const facts = [
      device.usedBy ? `lo usa ${device.usedBy}` : 'no es de nadie en concreto',
      versions || device.system,
      device.memoryGb && `${device.memoryGb} GB de memoria`,
      device.storageGb && `${device.storageGb} GB de disco`,
    ]
    return `- ${device.name}${device.code ? ` (${device.code})` : ''}: ${facts.filter(Boolean).join(', ')}.`
  })
  const count = fits.length === devices.length ? total : fits.length
  return [`${count} ${count === 1 ? 'equipo' : 'equipos'}:`, ...lines].join('\n')
}

function filterOf(asked: string): (device: Device) => boolean {
  const below = /menos de (\d+) ?gb/.exec(asked)?.[1]
  if (below) return ({ memoryGb }) => memoryGb !== null && memoryGb < Number(below)
  if (/portatil/.test(asked)) return ({ kind }) => kind === 'laptop'
  if (/servidor/.test(asked)) return ({ kind }) => kind === 'server'
  if (/impresora/.test(asked)) return ({ kind }) => kind === 'printer'
  return () => true
}
