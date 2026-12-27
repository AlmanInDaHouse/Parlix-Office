const BLOCKS = {
  organization: '0a000001',
  department: '0a000002',
  person: '0a000003',
  responsibility: '0a000004',
  agent: '0a000005',
  device: '0a000006',
  document: '0a000008',
} as const

/** Fixed UUIDs for the example data, so that loading it twice gives the same company. */
export function demoId(kind: keyof typeof BLOCKS, index: number) {
  return `${BLOCKS[kind]}-0000-4000-8000-${String(index).padStart(12, '0')}`
}
