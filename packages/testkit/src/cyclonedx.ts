/**
 * Writes the inventory of an example device as the three CycloneDX documents of the brief. The names
 * of the properties are the ones cdxgen uses for real machines, so both kinds read the same.
 */
export interface CycloneDxDocument {
  bomFormat: 'CycloneDX'
  specVersion: '1.6'
  serialNumber: string
  version: number
  metadata: {
    timestamp: string
    lifecycles: { phase: 'operations' | 'build' }[]
    tools: { components: { type: 'application'; name: string; version: string }[] }
    component: CycloneDxComponent
  }
  components: CycloneDxComponent[]
  dependencies: { ref: string; dependsOn?: string[] }[]
}
export interface CycloneDxComponent {
  type: 'device' | 'operating-system' | 'application' | 'firmware' | 'library'
  'bom-ref': string
  name: string
  version?: string
  description?: string
  publisher?: string
  manufacturer?: { name: string }
  purl?: string
  properties?: { name: string; value: string }[]
}

export interface Hardware {
  maker: string
  model: string
  processor?: { name: string; threads: number }
  memoryGb?: number
  /** Name and size in GB. */
  disks?: [name: string, gb: number][]
  graphics?: string
  screen?: string
  firmware: string
}
export interface Software {
  system: { name: string; version: string } | null
  /** Name, version and who makes it. */
  apps: [name: string, version: string, publisher: string][]
}
export interface Application {
  name: string
  version: string
  description: string
  /** npm packages it uses directly, and what each one brings along. */
  libraries: { name: string; version: string; uses?: string[] }[]
}

const GB = 1_000_000_000
const GIB = 1024 ** 3
const WHEN = '2026-12-01T08:00:00Z'

function document(
  serial: number,
  phase: 'operations' | 'build',
  subject: Omit<CycloneDxComponent, 'bom-ref'>,
  components: CycloneDxComponent[],
  dependencies?: CycloneDxDocument['dependencies'],
): CycloneDxDocument {
  const root = { ...subject, 'bom-ref': 'sujeto' }
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    serialNumber: `urn:uuid:0a000007-0000-4000-8000-${String(serial).padStart(12, '0')}`,
    version: 1,
    metadata: {
      timestamp: WHEN,
      lifecycles: [{ phase }],
      tools: { components: [{ type: 'application', name: 'datos-de-ejemplo', version: '1' }] },
      component: root,
    },
    components,
    dependencies: dependencies ?? [
      { ref: root['bom-ref'], dependsOn: components.map((component) => component['bom-ref']) },
    ],
  }
}

const hardwareClass = (value: string) => ({ name: 'cdx:hbom:hardwareClass', value })

/** `code` is the label stuck on the machine: `NB-COM-01`. */
export function hardwareDocument(serial: number, code: string, kind: string, hardware: Hardware) {
  const { maker, model, processor, memoryGb, disks = [], graphics, screen, firmware } = hardware
  const parts: CycloneDxComponent[] = []
  const add = (ref: string, name: string, type: string, properties: Record<string, string> = {}) =>
    parts.push({
      type: 'device',
      'bom-ref': ref,
      name,
      properties: [
        hardwareClass(type),
        ...Object.entries(properties).map(([key, value]) => ({ name: `cdx:hbom:${key}`, value })),
      ],
    })
  if (processor)
    add('procesador', processor.name, 'processor', { logicalCpuCount: String(processor.threads) })
  if (memoryGb)
    add('memoria', 'Memoria del sistema', 'memory', { sizeBytes: String(memoryGb * GIB) })
  disks.forEach(([name, gb], index) => {
    add(`disco-${index + 1}`, name, 'storage', { capacityBytes: String(gb * GB) })
  })
  if (graphics) add('grafica', graphics, 'display-adapter')
  if (screen) add('pantalla', screen, 'display')
  parts.push({
    type: 'firmware',
    'bom-ref': 'firmware',
    name: `Firmware de ${maker}`,
    version: firmware,
    properties: [hardwareClass('firmware')],
  })
  return document(
    serial,
    'operations',
    {
      type: 'device',
      name: `${maker} ${model}`,
      description: kind,
      manufacturer: { name: maker },
      properties: [{ name: 'cdx:device:sku', value: code }],
    },
    parts,
  )
}

export function softwareDocument(serial: number, code: string, software: Software) {
  const { system, apps } = software
  return document(serial, 'operations', { type: 'device', name: code }, [
    ...(system ? [{ type: 'operating-system' as const, 'bom-ref': 'sistema', ...system }] : []),
    ...apps.map(([name, version, publisher], index) => ({
      type: 'application' as const,
      'bom-ref': `programa-${index + 1}`,
      name,
      version,
      publisher,
    })),
  ])
}

export function applicationDocument(serial: number, application: Application) {
  const { name, version, description, libraries } = application
  const ref = (library: { name: string; version: string }) =>
    `pkg:npm/${library.name}@${library.version}`
  const byName = new Map(libraries.map((library) => [library.name, ref(library)]))
  const brought = new Set(libraries.flatMap((library) => library.uses ?? []))
  return document(
    serial,
    'build',
    { type: 'application', name, version, description },
    libraries.map((library) => ({
      type: 'library',
      'bom-ref': ref(library),
      name: library.name,
      version: library.version,
      purl: ref(library),
    })),
    [
      { ref: 'sujeto', dependsOn: libraries.filter((l) => !brought.has(l.name)).map(ref) },
      ...libraries.map((library) => ({
        ref: ref(library),
        dependsOn: (library.uses ?? []).map((used) => {
          const found = byName.get(used)
          if (!found) throw new Error(`${library.name} usa ${used}, que no está en la lista`)
          return found
        }),
      })),
    ],
  )
}
